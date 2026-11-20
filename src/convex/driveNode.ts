"use node";

/**
 * Google Drive uploads for Steward.
 *
 * Reports are generated in the browser (jsPDF) and handed here as base64, so
 * the ministry's Drive credentials never leave the server: the browser never
 * sees a token, and a report can't be uploaded anywhere but the configured
 * folder.
 *
 * Authentication is an OAuth 2.0 refresh token for the destination account,
 * which can arrive two ways:
 *
 *   1. Pasted into the platform Keys tab (see `DRIVE_ENV_VARS` in drive.ts) —
 *      GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REFRESH_TOKEN.
 *   2. Obtained in-app through the **device-code flow** (`startDeviceAuth` →
 *      the Administrator visits google.com/device and types a short code →
 *      `pollDeviceAuth` stores the refresh token in Convex). This needs a
 *      second OAuth client of type "TVs and Limited Input devices"
 *      (`DEVICE_ENV_VARS`) — Google refuses the device flow for
 *      Web-application clients — and it avoids redirect URIs entirely.
 *      Google also restricts the device flow to the per-file `drive.file`
 *      scope (everything broader is rejected with `invalid_scope`), so this
 *      route always lands in a folder Steward created itself.
 *
 * A Pasted token wins when both exist, because the Administrator set it
 * deliberately. Everything remains Administrator-only (checked via
 * `internal.drive.assertAdmin` before anything is sent to Google), and the
 * token never leaves the server.
 */

import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  DEVICE_ENV_VARS,
  DRIVE_ENV_VARS,
  DRIVE_FILE_SCOPE,
  scopeAllowsExistingFolders,
} from "./drive";

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const TOKENINFO_ENDPOINT = "https://oauth2.googleapis.com/tokeninfo";
/** RFC 8628 grant type for polling a device code. */
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const DEVICE_CODE_ENDPOINT = "https://oauth2.googleapis.com/device/code";
const DEVICE_VERIFY_URL = "https://www.google.com/device";
const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";

/** The env var holding the secret for the device-code OAuth client. */
export const DEVICE_CLIENT_SECRET_KEY = "GOOGLE_DEVICE_CLIENT_SECRET";

/**
 * The scope the device flow asks for.
 *
 * `drive.file` (per-file access) is the **only** Drive scope Google allows in
 * the device flow — requesting `auth/drive`, `drive.readonly`,
 * `drive.metadata.readonly` or `drive.appdata` all come back as
 * `invalid_scope`. It is also enough for what Steward does: create the reports
 * folder and write PDFs into it. The consequence is that a Folder ID pasted
 * from My Drive is not visible under it, so the device route always uses a
 * folder Steward owns.
 */
export const DEVICE_SCOPE = DRIVE_FILE_SCOPE;

/** Folders the reports land in when the Administrator names none. */
export const DEFAULT_FOLDER_NAME = "Steward Reports";

/** Google Docs/Drive folder MIME type. */
const FOLDER_MIME = "application/vnd.google-apps.folder";

/**
 * Convex caps action arguments well above this; the limit here is about sense,
 * not protocol. A table report is a few hundred KB at most.
 */
export const MAX_PDF_BYTES = 8 * 1024 * 1024;

/** How many characters of a Google error message to show the Administrator. */
const MAX_ERROR_LENGTH = 300;

/* ------------------------------------------------------------------ */
/* Pure helpers (unit-tested in __tests__/drive.test.ts)               */
/* ------------------------------------------------------------------ */

/**
 * Escape a value for a Drive API `q` clause.
 *
 * Drive's query language is string-based, so an unescaped apostrophe in a
 * folder name (e.g. "Finance Head's Reports") would break the query or let a
 * settings field inject extra clauses. Backslash first, then the quote.
 */
export function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/** Drive query for a folder of this name that still exists. */
export function folderQuery(name: string): string {
  return `name = '${escapeDriveQueryValue(name)}' and mimeType = '${FOLDER_MIME}' and trashed = false`;
}

/**
 * Whether a settings value is a Drive folder ID rather than a folder name.
 *
 * Drive IDs are long opaque URL-safe strings; a human-typed name almost never
 * looks like one. This decides whether we use the value directly or search for
 * a folder by name, so an Administrator can paste either one.
 */
export function looksLikeFolderId(value: string): boolean {
  const trimmed = value.trim();
  return /^[A-Za-z0-9_-]{20,}$/.test(trimmed) && !trimmed.includes(" ");
}

/**
 * The folder to upload into: an explicit ID wins, then a configured name,
 * then the default. Never empty, so an upload can't land loose in My Drive.
 */
export function resolveFolderName(folderName: string): string {
  return folderName.trim() || DEFAULT_FOLDER_NAME;
}

/** Validate the base64 payload, returning a readable error or null. */
export function checkPdfPayload(base64: string): string | null {
  if (!base64 || !base64.trim()) return "The report was empty, so nothing was uploaded.";
  // Base64 is ~4/3 of the binary size.
  if (base64.length > MAX_PDF_BYTES) {
    return "This report is too large to upload to Google Drive. Narrow the period or export it instead.";
  }
  return null;
}

/** Trim a Google error message to something a human can read. */
export function readGoogleError(body: unknown, status: number): string {
  if (body && typeof body === "object") {
    const record = body as {
      error?: { message?: string } | string;
      message?: string;
    };
    const nested =
      typeof record.error === "object" ? record.error?.message : record.error;
    const message = nested || record.message;
    if (typeof message === "string" && message.trim()) {
      // Token-endpoint errors leave `error` as a bare snake_case code and put
      // the readable text in `error_description`, so keep both when that is the
      // shape we got.
      const description = (record as { error_description?: unknown })
        .error_description;
      if (
        typeof description === "string" &&
        description.trim() &&
        /^[a-z_]+$/.test(message.trim())
      ) {
        return `${message.trim()}: ${description.trim()}`.slice(
          0,
          MAX_ERROR_LENGTH,
        );
      }
      return message.trim().slice(0, MAX_ERROR_LENGTH);
    }
  }
  return `HTTP ${status}`;
}

/* ------------------------------------------------------------------ */
/* Device-code flow helpers                                            */
/* ------------------------------------------------------------------ */

/** What one poll of the token endpoint told us. */
export type DevicePollOutcome =
  | { kind: "pending"; slowDown: boolean }
  | {
      kind: "approved";
      refreshToken: string;
      scopes: string | null;
      /** Short-lived token from the same response, used to name the account. */
      accessToken: string;
    }
  | { kind: "denied" }
  | { kind: "expired" }
  | { kind: "failed"; message: string };

export interface DeviceCodeChallenge {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  /** Seconds until the code stops working. */
  expiresIn: number;
  /** Minimum seconds between polls. */
  interval: number;
}

/**
 * Read the device authorization response.
 *
 * Google answers with `device_code`, `user_code`, `verification_url`,
 * `expires_in` and `interval`. `verification_url` is also served as
 * `verification_uri`, which is the RFC name — accept either.
 */
export function readDeviceChallenge(
  body: unknown,
  status: number,
): DeviceCodeChallenge | { error: string } {
  const record = (body ?? {}) as Record<string, unknown>;
  const deviceCode = record.device_code;
  const userCode = record.user_code;
  if (typeof deviceCode !== "string" || typeof userCode !== "string") {
    return {
      error: deviceFlowFailureMessage(
        readGoogleError(body, status),
        status,
      ),
    };
  }
  const verificationUrl =
    typeof record.verification_url === "string"
      ? record.verification_url
      : typeof record.verification_uri === "string"
        ? record.verification_uri
        : DEVICE_VERIFY_URL;
  const expiresIn =
    typeof record.expires_in === "number" && record.expires_in > 0
      ? record.expires_in
      : 1800;
  const interval =
    typeof record.interval === "number" && record.interval > 0
      ? record.interval
      : 5;
  return { deviceCode, userCode, verificationUrl, expiresIn, interval };
}

/**
 * Read one device-code poll.
 *
 * Google answers a poll with an HTTP error while the user is still typing the
 * code, so the `error` field — not the status code — decides the outcome:
 *
 *   authorization_pending — keep waiting
 *   slow_down             — poll less often (and honour the new interval)
 *   access_denied         — the user clicked Deny
 *   expired_token         — the code timed out; start again
 */
export function readDevicePollOutcome(
  body: unknown,
  status: number,
): DevicePollOutcome {
  const record = (body ?? {}) as Record<string, unknown>;

  const accessToken = record.access_token;
  if (status >= 200 && status < 300 && typeof accessToken === "string") {
    const refreshToken = record.refresh_token;
    if (typeof refreshToken !== "string" || !refreshToken) {
      return {
        kind: "failed",
        message:
          "Google approved the connection but returned no refresh token, so Steward cannot keep uploading after this hour. Disconnect the app in the Google account (Third-party access) and connect again.",
      };
    }
    return {
      kind: "approved",
      refreshToken,
      accessToken,
      scopes: typeof record.scope === "string" ? record.scope : null,
    };
  }

  const code = typeof record.error === "string" ? record.error : "";
  if (code === "authorization_pending") return { kind: "pending", slowDown: false };
  if (code === "slow_down") return { kind: "pending", slowDown: true };
  if (code === "access_denied") return { kind: "denied" };
  if (code === "expired_token") return { kind: "expired" };

  return {
    kind: "failed",
    message: deviceFlowFailureMessage(readGoogleError(body, status), status),
  };
}

/**
 * Turn a device-flow failure into something actionable.
 *
 * The one an Administrator will actually hit is `invalid_client`: Google only
 * runs the device flow for clients of type "TVs and Limited Input devices", and
 * that is invisible from the client ID. `invalid_grant` on a poll means the code
 * was already used or superseded.
 */
export function deviceFlowFailureMessage(detail: string, status = 0): string {
  const lowered = detail.toLowerCase();
  if (lowered.includes("invalid_client") || lowered.includes("invalid_request")) {
    return "Google refused the device-code request. The device flow needs an OAuth client of type \"TVs and Limited Input devices\" — an Administrator must create that client type in Google Cloud and add its ID and secret as GOOGLE_DEVICE_CLIENT_ID and GOOGLE_DEVICE_CLIENT_SECRET.";
  }
  if (lowered.includes("invalid_scope")) {
    return "Google refused the requested Drive access. The device flow only allows the per-file drive.file scope, so this is a configuration problem — an Administrator should report it rather than retry.";
  }
  if (lowered.includes("invalid_grant")) {
    return "This connect code is no longer valid — it was already used or replaced. Start the connection again to get a fresh code.";
  }
  return `Google refused the device-code request: ${detail}${status ? ` (HTTP ${status})` : ""}`;
}

/* ------------------------------------------------------------------ */
/* Google API calls                                                    */
/* ------------------------------------------------------------------ */

/** Where a working set of credentials came from. */
export type CredentialSource = "app" | "environment";

export interface GoogleCreds {
  source: CredentialSource;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

/**
 * Every usable set of credentials, best first.
 *
 * Two connections can be in place at once, and both can be deliberate:
 *
 *   1. "app"         — the token Steward obtained itself through the device
 *                      flow. Preferred, because it is the newest deliberate
 *                      action, it is the one Settings can revoke, and Steward
 *                      knows the client that issued it.
 *   2. "environment" — the pair pasted into the Keys tab (the OAuth Playground
 *                      route). Kept as a fallback: if the app token lapses the
 *                      ministry keeps uploading instead of going dark.
 *
 * A set is only usable when the refresh token *and* the client that issued it
 * are both present — a token is meaningless without its own client pair.
 */
export function credentialCandidates(input: {
  environment: {
    clientId?: string;
    clientSecret?: string;
    refreshToken?: string;
  };
  stored: {
    refreshToken: string;
    clientId: string;
    clientSecretKey: string;
  } | null;
  /** Resolves the env var holding the stored token's client secret. */
  secretFor: (key: string) => string | undefined;
}): GoogleCreds[] {
  const candidates: GoogleCreds[] = [];
  const seen = new Set<string>();
  const add = (creds: GoogleCreds) => {
    const key = `${creds.clientId}:${creds.refreshToken}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(creds);
  };

  const stored = input.stored;
  if (stored?.refreshToken && stored.clientId && stored.clientSecretKey) {
    const secret = input.secretFor(stored.clientSecretKey);
    if (secret) {
      add({
        source: "app",
        clientId: stored.clientId,
        clientSecret: secret,
        refreshToken: stored.refreshToken,
      });
    }
  }

  const env = input.environment;
  if (env.clientId && env.clientSecret && env.refreshToken) {
    add({
      source: "environment",
      clientId: env.clientId,
      clientSecret: env.clientSecret,
      refreshToken: env.refreshToken,
    });
  }

  return candidates;
}

/** The candidates this deployment actually has, best first. */
async function resolveCreds(ctx: any): Promise<GoogleCreds[]> {
  return credentialCandidates({
    environment: {
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      refreshToken: process.env.GOOGLE_REFRESH_TOKEN,
    },
    stored: await ctx.runQuery(internal.drive.storedToken, {}),
    secretFor: (key) => process.env[key],
  });
}

/** The device-code OAuth client, or null when it isn't configured. */
function deviceClient(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.GOOGLE_DEVICE_CLIENT_ID;
  const clientSecret = process.env[DEVICE_CLIENT_SECRET_KEY];
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

/** The message an Administrator sees when the keys are missing. */
function notConfiguredMessage(): string {
  return `Google Drive is not connected yet. An Administrator needs to either add ${DRIVE_ENV_VARS.join(", ")} in the app Keys tab, or connect in Settings with a device code (which needs ${DEVICE_ENV_VARS.join(" and ")}).`;
}

/**
 * Turn a Google token-endpoint error into something an Administrator can act
 * on. Two failures matter, and telling them apart saves a lot of guessing:
 *
 *   invalid_grant       — the refresh token expired or was revoked (usually
 *                         because the OAuth consent screen is still in
 *                         Testing, where Google expires them after 7 days).
 *   unauthorized_client — the refresh token was minted by a *different*
 *                         OAuth client than GOOGLE_CLIENT_ID, which normally
 *                         means it came from the OAuth Playground without
 *                         "Use your own OAuth credentials" ticked.
 */
export function authFailureMessage(detail: string): string {
  const lowered = detail.toLowerCase();
  if (lowered.includes("invalid_grant")) {
    return "Google rejected the saved access. The refresh token has expired or been revoked — an Administrator must generate a new one.";
  }
  if (lowered.includes("unauthorized_client")) {
    return "Google rejected the saved access because the refresh token belongs to a different OAuth client. An Administrator must generate a new token in the OAuth Playground with \"Use your own OAuth credentials\" ticked and the same GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET that are configured here.";
  }
  return `Google refused the connection: ${detail}`;
}

/** Exchange one refresh token for a short-lived access token. */
async function exchangeRefreshToken(creds: GoogleCreds): Promise<string> {
  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: creds.refreshToken,
      grant_type: "refresh_token",
    }).toString(),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ConvexError(
      authFailureMessage(readGoogleError(body, response.status)),
    );
  }
  const token = (body as { access_token?: string } | null)?.access_token;
  if (!token) {
    throw new ConvexError(
      `Google returned no access token — check ${DRIVE_ENV_VARS.join(", ")} in the Keys tab, or reconnect Google Drive in Settings.`,
    );
  }
  return token;
}

/**
 * The first candidate Google accepts, plus which connection produced it.
 *
 * This is what makes an upload survive a lapsed credential: candidates are
 * tried best-first, and only a credential Google *rejected* moves on to the
 * next one. A failure to reach Google is thrown straight away, because the
 * other token would fail identically — and reporting a network problem as
 * "token revoked" would send an Administrator hunting for the wrong thing.
 *
 * Exported for tests: the fallback is the whole point of two connections, so
 * it is proven directly rather than only through a live upload.
 */
export async function firstWorkingAccessToken(
  candidates: GoogleCreds[],
  exchange: (creds: GoogleCreds) => Promise<string>,
): Promise<{ token: string; source: CredentialSource }> {
  const failures: { source: CredentialSource; detail: string }[] = [];

  for (const creds of candidates) {
    try {
      return { token: await exchange(creds), source: creds.source };
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      failures.push({
        source: creds.source,
        detail: typeof error.data === "string" ? error.data : error.message,
      });
    }
  }

  if (failures.length === 0) {
    throw new ConvexError(notConfiguredMessage());
  }
  // With a single connection, Google's own explanation is the whole story, so
  // it is passed through untouched. With two, say which one failed.
  if (failures.length === 1) throw new ConvexError(failures[0].detail);
  throw new ConvexError(
    `No saved Google connection is usable — ${failures
      .map(
        (failure) =>
          `${failure.source === "app" ? "the in-app connection" : "the Keys tab token"}: ${failure.detail}`,
      )
      .join("; ")}`,
  );
}

/**
 * The deployment's working access token. Exported for the fallback test, which
 * drives it with a stubbed Google token endpoint.
 */
export async function getAccessToken(
  ctx: any,
): Promise<{ token: string; source: CredentialSource }> {
  const candidates = await resolveCreds(ctx);
  if (candidates.length === 0) throw new ConvexError(notConfiguredMessage());
  return firstWorkingAccessToken(candidates, exchangeRefreshToken);
}

/**
 * The scopes the access token actually carries.
 *
 * Google only discloses them here (or on refresh), and they decide whether a
 * pasted Folder ID is even visible to Steward — so Settings shows them rather
 * than leaving an Administrator to guess.
 */
async function fetchScopes(token: string): Promise<string | null> {
  const response = await fetch(
    `${TOKENINFO_ENDPOINT}?access_token=${encodeURIComponent(token)}`,
  );
  if (!response.ok) return null;
  const body = await response.json().catch(() => null);
  const scope = (body as { scope?: unknown } | null)?.scope;
  return typeof scope === "string" ? scope : null;
}

async function googleJson(
  url: string,
  init: RequestInit,
  fallbackMessage: string,
): Promise<Record<string, unknown>> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ConvexError(`${fallbackMessage}: ${readGoogleError(body, response.status)}`);
  }
  return (body ?? {}) as Record<string, unknown>;
}

/** The Google account the credentials actually belong to. */
async function fetchAccount(
  token: string,
): Promise<{ email: string | null; name: string | null }> {
  const about = await googleJson(
    `${DRIVE_API}/about?fields=user(emailAddress,displayName)`,
    { headers: { authorization: `Bearer ${token}` } },
    "Could not read the Google account",
  );
  const user = (about.user ?? {}) as {
    emailAddress?: string;
    displayName?: string;
  };
  return {
    email: user.emailAddress ?? null,
    name: user.displayName ?? null,
  };
}

/**
 * Resolve the upload folder: use the configured ID when given, otherwise find
 * a folder of that name, otherwise create it. Returns its ID and name.
 */
async function resolveFolder(
  token: string,
  config: { folderId: string; folderName: string },
): Promise<{ id: string; name: string }> {
  if (config.folderId) {
    let folder: Record<string, unknown>;
    try {
      folder = await googleJson(
        `${DRIVE_API}/files/${encodeURIComponent(config.folderId)}?fields=id,name,trashed&supportsAllDrives=true`,
        { headers: { authorization: `Bearer ${token}` } },
        "The configured Drive folder could not be opened",
      );
    } catch (error) {
      // The usual cause is a token minted with the narrow `drive.file` scope:
      // it can only see files Steward itself created, so a folder a person made
      // in Drive looks like it does not exist. Say so instead of "not found".
      throw new ConvexError(
        `${error instanceof Error ? error.message : "The configured Drive folder could not be opened"}. If the folder exists, the saved Google access only covers files Steward created — an Administrator needs a refresh token with the full Drive scope, or should leave the folder ID empty and let Steward create the folder.`,
      );
    }
    if (folder.trashed === true) {
      throw new ConvexError(
        "The configured Drive folder is in the trash — an Administrator needs to restore it or set a different folder.",
      );
    }
    return {
      id: String(folder.id ?? config.folderId),
      name: String(folder.name ?? resolveFolderName(config.folderName)),
    };
  }

  const name = resolveFolderName(config.folderName);
  const search = await googleJson(
    `${DRIVE_API}/files?q=${encodeURIComponent(folderQuery(name))}&fields=files(id,name)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { headers: { authorization: `Bearer ${token}` } },
    "Could not look for the Drive folder",
  );
  const files = (search.files ?? []) as { id?: string; name?: string }[];
  if (files.length > 0 && files[0].id) {
    return { id: files[0].id, name: files[0].name ?? name };
  }

  const created = await googleJson(
    `${DRIVE_API}/files?fields=id,name&supportsAllDrives=true`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME }),
    },
    "Could not create the Drive folder",
  );
  return { id: String(created.id), name: String(created.name ?? name) };
}

/**
 * Upload a PDF as a single multipart/related request.
 *
 * Multipart is the right call here: one round trip, and the metadata (name and
 * parent folder) travels with the bytes instead of a follow-up rename.
 */
async function uploadPdf(options: {
  token: string;
  filename: string;
  /** Human-readable description stored on the Drive file itself. */
  description?: string;
  folderId: string;
  pdfBase64: string;
}): Promise<{ id: string; webLink: string | null }> {
  const boundary = `steward-${Date.now().toString(36)}`;
  const metadata = JSON.stringify({
    name: options.filename,
    mimeType: "application/pdf",
    parents: [options.folderId],
    ...(options.description ? { description: options.description } : {}),
  });
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
    ),
    Buffer.from(`--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`),
    Buffer.from(options.pdfBase64, "base64"),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);

  const response = await fetch(
    `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,webViewLink&supportsAllDrives=true`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${options.token}`,
        "content-type": `multipart/related; boundary=${boundary}`,
      },
      body: new Uint8Array(body),
    },
  );
  const parsed = await response.json().catch(() => null);
  if (!response.ok) {
    // 403 with insufficient scope/space and 404 on a bad folder ID are the
    // failures an Administrator can actually act on, so they are surfaced.
    throw new ConvexError(
      `Google Drive refused the upload: ${readGoogleError(parsed, response.status)}`,
    );
  }
  const file = (parsed ?? {}) as { id?: string; webViewLink?: string };
  if (!file.id) {
    throw new ConvexError(
      "Google Drive accepted the upload but returned no file — check the folder in Drive.",
    );
  }
  return { id: file.id, webLink: file.webViewLink ?? null };
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

/**
 * Upload the current report to the configured Drive folder.
 *
 * The browser sends the PDF it just rendered, so what lands in Drive is exactly
 * what the Administrator saw. Only an Administrator may call this, and each
 * upload is written to the audit log.
 */
export const uploadReport = action({
  args: {
    filename: v.string(),
    title: v.string(),
    subtitle: v.optional(v.string()),
    /** The rendered PDF, base64 (no data-URI prefix). */
    pdfBase64: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError("You must be signed in to upload a report.");
    }
    const actor = await ctx.runQuery(internal.drive.assertAdmin, {});

    const filename = args.filename.trim();
    if (!filename) {
      throw new ConvexError("The report has no filename, so nothing was uploaded.");
    }
    const payloadError = checkPdfPayload(args.pdfBase64);
    if (payloadError) throw new ConvexError(payloadError);

    const config = await ctx.runQuery(internal.drive.folderConfig, {});
    const { token, source } = await getAccessToken(ctx);
    const folder = await resolveFolder(token, config);
    // The report's title and period travel with the file as its Drive
    // description, so the folder stays readable months later.
    const description = [args.title.trim(), args.subtitle?.trim()]
      .filter(Boolean)
      .join(" — ");
    const file = await uploadPdf({
      token,
      // A stable, descriptive name: reports are re-uploaded every month, and
      // Drive allows duplicates by design (each export is a distinct record).
      filename,
      ...(description ? { description } : {}),
      folderId: folder.id,
      pdfBase64: args.pdfBase64,
    });

    const account = await fetchAccount(token).catch(() => ({
      email: null,
      name: null,
    }));

    await ctx.runMutation(internal.drive.recordUpload, {
      filename,
      fileId: file.id,
      ...(file.webLink ? { webLink: file.webLink } : {}),
      folderName: folder.name,
      ...(account.email ? { account: account.email } : {}),
      source,
      byName: actor.name?.trim() || actor.email || "Administrator",
      ...(actor.email ? { byEmail: actor.email } : {}),
    });

    return {
      fileId: file.id,
      webLink: file.webLink,
      folderName: folder.name,
      account: account.email,
      /** Which saved connection carried the upload. */
      source,
    };
  },
});

/**
 * Verify the ministry's Google connection and remember which account it
 * belongs to. Returns rather than throws on a Google refusal, so the
 * Administrator can see the reason inline.
 */
export const checkConnection = action({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError("You must be signed in to test the connection.");
    }
    await ctx.runQuery(internal.drive.assertAdmin, {});

    if ((await resolveCreds(ctx)).length === 0) {
      return { ok: false as const, error: notConfiguredMessage() };
    }

    try {
      const { token, source } = await getAccessToken(ctx);
      const account = await fetchAccount(token);
      const scopes = await fetchScopes(token).catch(() => null);
      await ctx.runMutation(internal.drive.recordCheck, {
        ...(account.email ? { account: account.email } : {}),
      });
      return {
        ok: true as const,
        account: account.email,
        name: account.name,
        scopes,
        /** False when the token can't see a folder a person created. */
        canUseExistingFolder: scopeAllowsExistingFolders(scopes),
        /** Which saved connection answered. */
        source,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not reach Google Drive.";
      await ctx.runMutation(internal.drive.recordCheck, { error: message });
      return { ok: false as const, error: message };
    }
  },
});

/** Message shown when the device-code OAuth client isn't configured. */
function deviceClientMissingMessage(): string {
  return `The in-app connection needs an OAuth client of type "TVs and Limited Input devices" — Google refuses the device flow for Web-application clients. An Administrator should create that client in Google Cloud and add its ID and secret as ${DEVICE_ENV_VARS.join(" and ")} in the app Keys tab.`;
}

/**
 * Begin a device-code connection: Google hands back a short code the
 * Administrator types at google.com/device.
 *
 * This is the alternative to the OAuth Playground, and it needs no redirect URI
 * — Steward asks for the code, the human approves it in their own browser, and
 * `pollDeviceAuth` collects the refresh token. Administrator only.
 */
export const startDeviceAuth = action({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError("You must be signed in to connect Google Drive.");
    }
    await ctx.runQuery(internal.drive.assertAdmin, {});

    const client = deviceClient();
    if (!client) {
      return { ok: false as const, error: deviceClientMissingMessage() };
    }

    const response = await fetch(DEVICE_CODE_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: client.clientId,
        // See DEVICE_SCOPE: the device flow allows `drive.file` and nothing
        // broader, so this route uses Steward's own folder.
        scope: DEVICE_SCOPE,
      }).toString(),
    });
    const body = await response.json().catch(() => null);
    const challenge = readDeviceChallenge(body, response.status);
    if ("error" in challenge) {
      return { ok: false as const, error: challenge.error };
    }

    const expiresAt = Date.now() + challenge.expiresIn * 1000;
    await ctx.runMutation(internal.drive.savePendingDevice, {
      deviceCode: challenge.deviceCode,
      userCode: challenge.userCode,
      expiresAt,
      interval: challenge.interval,
    });

    return {
      ok: true as const,
      userCode: challenge.userCode,
      verificationUrl: challenge.verificationUrl,
      expiresAt,
      interval: challenge.interval,
    };
  },
});

/**
 * Check a device-code connection once.
 *
 * The client polls this while its dialog is open, so the outcome is returned
 * rather than thrown: "pending" is the normal answer until the Administrator
 * approves the code in their browser. Once Google issues a refresh token it is
 * stored server-side and written to the audit log — the browser only ever sees
 * the account address.
 */
export type PollDeviceResult =
  | { status: "none" }
  | { status: "pending"; interval: number }
  | { status: "expired" }
  | { status: "denied" }
  | { status: "error"; error: string }
  | {
      status: "connected";
      account: string | null;
      scopes: string | null;
      /** True when the grant can only see files Steward created. */
      limitedScope: boolean;
    };

export const pollDeviceAuth = action({
  args: {},
  // Explicit return type: the generated API types include this action, and the
  // body reads them back through `internal.drive`, so inference would be
  // circular.
  handler: async (ctx): Promise<PollDeviceResult> => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError("You must be signed in to connect Google Drive.");
    }
    const actor = await ctx.runQuery(internal.drive.assertAdmin, {});

    const pending = await ctx.runQuery(internal.drive.pendingDevice, {});
    if (!pending) return { status: "none" as const };
    if (pending.expiresAt && Date.now() > pending.expiresAt) {
      await ctx.runMutation(internal.drive.clearPendingDevice, {});
      return { status: "expired" as const };
    }

    const client = deviceClient();
    if (!client) {
      await ctx.runMutation(internal.drive.clearPendingDevice, {});
      return { status: "error" as const, error: deviceClientMissingMessage() };
    }

    const response = await fetch(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: client.clientId,
        client_secret: client.clientSecret,
        device_code: pending.deviceCode,
        grant_type: DEVICE_GRANT,
      }).toString(),
    });
    const body = await response.json().catch(() => null);
    const outcome = readDevicePollOutcome(body, response.status);

    if (outcome.kind === "pending") {
      return {
        status: "pending" as const,
        // On slow_down Google wants a longer gap; 5s more is the documented
        // step and keeps a single dialog from hammering the endpoint.
        interval: outcome.slowDown ? pending.interval + 5 : pending.interval,
      };
    }
    if (outcome.kind === "denied" || outcome.kind === "expired") {
      await ctx.runMutation(internal.drive.clearPendingDevice, {});
      return { status: outcome.kind };
    }
    if (outcome.kind === "failed") {
      await ctx.runMutation(internal.drive.clearPendingDevice, {});
      return { status: "error" as const, error: outcome.message };
    }

    // Approved. Name the account while we still hold an access token; a failure
    // here must not undo a working token, so it is swallowed.
    const account = await fetchAccount(outcome.accessToken).catch(() => ({
      email: null,
      name: null,
    }));

    await ctx.runMutation(internal.drive.saveToken, {
      refreshToken: outcome.refreshToken,
      clientId: client.clientId,
      clientSecretKey: DEVICE_CLIENT_SECRET_KEY,
      ...(outcome.scopes ? { scopes: outcome.scopes } : {}),
      ...(account.email ? { account: account.email } : {}),
      byName: actor.name?.trim() || actor.email || "Administrator",
      ...(actor.email ? { byEmail: actor.email } : {}),
    });

    return {
      status: "connected",
      account: account.email,
      scopes: outcome.scopes,
      limitedScope: !scopeAllowsExistingFolders(outcome.scopes),
    };
  },
});

/** Abandon an in-flight device-code connection (Administrator only). */
export const cancelDeviceAuth = action({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError("You must be signed in to connect Google Drive.");
    }
    await ctx.runQuery(internal.drive.assertAdmin, {});
    await ctx.runMutation(internal.drive.clearPendingDevice, {});
    return { ok: true as const };
  },
});
