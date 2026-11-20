/**
 * Google Drive integration — server state.
 *
 * The actual upload lives in `driveNode.ts` (Google's API client needs the
 * Node runtime, and the token exchange uses secrets). This module holds the
 * database side that the node action and the UI both need:
 *
 *   - `status`           (query)           what the Reports/Settings pages show
 *   - `assertAdmin`      (internalQuery)   the authorization gate the action runs
 *   - `folderConfig`     (internalQuery)   destination folder + account settings
 *   - `storedToken`      (internalQuery)   the app-obtained refresh token
 *   - `pendingDevice`    (internalQuery)   a device-code handshake in flight
 *   - `savePendingDevice`(internalMutation)
 *   - `clearPendingDevice`(internalMutation)
 *   - `saveToken`        (internalMutation) store a token + audit the connection
 *   - `disconnect`       (mutation)        forget the app-obtained token
 *   - `recordCheck`      (internalMutation) the result of a connection test
 *   - `recordUpload`     (internalMutation) the last upload + audit trail
 *
 * SECURITY: every public entry point resolves the caller's role server-side
 * (`requireAdmin`). Uploading a report is an Administrator action — the
 * credentials are ministry-wide, so a Finance Head or Auditor must not be able
 * to write into the ministry's Drive.
 *
 * Two ways to connect, and both are supported at once (the environment wins
 * when it is set):
 *   1. Keys tab — GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REFRESH_TOKEN
 *      for the destination Google account, i.e. the OAuth Playground route.
 *   2. In-app device code — the Administrator opens google.com/device, types a
 *      short code and Steward stores the refresh token itself. Needs a *second*
 *      OAuth client of type "TVs and Limited Input devices":
 *      GOOGLE_DEVICE_CLIENT_ID / GOOGLE_DEVICE_CLIENT_SECRET.
 * Either way the token stays server-side; the browser never sees it.
 */

import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { requireAdmin } from "./authz";

const SETTINGS_COLLECTION = "settings";
const SETTINGS_ID = "main";

/** Singleton row describing the Drive connection and its last upload. */
const DRIVE_COLLECTION = "drive";
const DRIVE_ID = "main";

/**
 * Environment variables for a hand-minted (Playground) connection.
 * Order is the order shown in the UI.
 */
export const DRIVE_ENV_VARS = [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REFRESH_TOKEN",
] as const;

/**
 * Environment variables for the in-app device-code connection. These belong to
 * a separate OAuth client of type "TVs and Limited Input devices", because
 * Google refuses the device flow for Web-application clients.
 */
export const DEVICE_ENV_VARS = [
  "GOOGLE_DEVICE_CLIENT_ID",
  "GOOGLE_DEVICE_CLIENT_SECRET",
] as const;

/**
 * Scopes Steward knows about, and what each one buys.
 *
 * `drive.file` is per-file access: it covers the files Steward created itself,
 * so a pasted Folder ID looks like it does not exist under it. The full Drive
 * scope reaches folders a person made, but Google only grants it through the
 * Playground route with a Web-application client — the in-app device flow
 * rejects every Drive scope except `drive.file` (see DEVICE_SCOPE in
 * driveNode.ts), so an app-connected token always uses Steward's own folder.
 */
export const FULL_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

/**
 * Whether a granted scope covers folders a person created in Drive.
 *
 * Unknown scopes report true: a hand-minted token may not disclose its scopes
 * until it refreshes, and a false warning would be worse than none.
 */
export function scopeAllowsExistingFolders(scopes: string | null): boolean {
  if (!scopes) return true;
  return scopes.split(/\s+/).includes(FULL_DRIVE_SCOPE);
}

/** A folder the ministry's reports are uploaded into. */
export interface DriveFolderConfig {
  /** Folder ID pasted by the Administrator, when one is set. */
  folderId: string;
  /** Folder name to find (or create) when no ID is set. */
  folderName: string;
  /** Expected destination account, for the mismatch warning. */
  destinationEmail: string;
}

export interface DriveUploadSummary {
  filename: string;
  fileId: string;
  webLink: string | null;
  folderName: string;
  at: number;
  byName: string;
  byEmail: string | null;
  /**
   * Which saved connection carried the upload: "app" (the one Steward obtained
   * itself) or "environment" (the Keys-tab token, used as a fallback). Recorded
   * so a fallback is visible in the trail instead of silent.
   */
  source?: string | null;
}

/** Stored connection state (the `drive/main` row). */
interface DriveState {
  id: string;
  /** Authenticated Google account from the last successful check. */
  account: string | null;
  checkedAt: number | null;
  checkError: string | null;
  lastUpload: DriveUploadSummary | null;
}

/* ------------------------------------------------------------------ */
/* Connection state                                                    */
/* ------------------------------------------------------------------ */

const AUTH_COLLECTION = "driveAuth";

/** The refresh token Steward obtained through the device flow. */
export interface StoredDriveToken {
  refreshToken: string;
  clientId: string;
  /** Name of the env var holding this client's secret. */
  clientSecretKey: string;
  scopes: string | null;
  obtainedAt: number | null;
}

/** A device-code handshake the Administrator has started but not finished. */
export interface PendingDeviceAuth {
  deviceCode: string;
  userCode: string;
  expiresAt: number;
  /** Seconds Google asks us to wait between polls. */
  interval: number;
}

/** Which of the device-flow keys are configured (presence only, never values). */
function missingDeviceKeys(): string[] {
  return DEVICE_ENV_VARS.filter((name) => !process.env[name]);
}

/** Read the app-obtained token row, or null when there isn't one. */
async function loadStoredToken(ctx: any): Promise<StoredDriveToken | null> {
  const row = await ctx.db
    .query(AUTH_COLLECTION)
    .withIndex("by_kind", (q: any) => q.eq("kind", "token"))
    .first();
  const value = (row ?? {}) as Record<string, unknown>;
  if (typeof value.refreshToken !== "string" || !value.refreshToken) return null;
  return {
    refreshToken: value.refreshToken,
    clientId: typeof value.clientId === "string" ? value.clientId : "",
    clientSecretKey:
      typeof value.clientSecretKey === "string" ? value.clientSecretKey : "",
    scopes: typeof value.scopes === "string" ? value.scopes : null,
    obtainedAt: typeof value.obtainedAt === "number" ? value.obtainedAt : null,
  };
}

/** Read the in-flight device handshake, with its row id for updates. */
async function loadPendingDevice(
  ctx: any,
): Promise<{ rowId: any; pending: PendingDeviceAuth | null }> {
  const row = await ctx.db
    .query(AUTH_COLLECTION)
    .withIndex("by_kind", (q: any) => q.eq("kind", "pending"))
    .first();
  const value = (row ?? {}) as Record<string, unknown>;
  if (
    typeof value.deviceCode !== "string" ||
    typeof value.userCode !== "string"
  ) {
    return { rowId: row?._id ?? null, pending: null };
  }
  return {
    rowId: row?._id ?? null,
    pending: {
      deviceCode: value.deviceCode,
      userCode: value.userCode,
      expiresAt: typeof value.expiresAt === "number" ? value.expiresAt : 0,
      interval: typeof value.interval === "number" ? value.interval : 5,
    },
  };
}

/**
 * Which credentials the Administrator still has to supply.
 *
 * The client ID + secret are always required — a stored token is useless
 * without the client that issued it. The refresh token may come from either
 * place, so it is only missing when neither has one.
 */
function missingCredentialKeys(
  hasEnvToken: boolean,
  hasStoredToken: boolean,
): string[] {
  const clientKeys = DRIVE_ENV_VARS.slice(0, 2).filter(
    (name) => !process.env[name],
  );
  if (clientKeys.length > 0) return clientKeys;
  if (!hasEnvToken && !hasStoredToken) return ["GOOGLE_REFRESH_TOKEN"];
  return [];
}

/** Read the ministry's Drive destination settings. */
async function loadFolderConfig(ctx: any): Promise<DriveFolderConfig> {
  const row = await ctx.db
    .query("records")
    .withIndex("by_collection_id", (q: any) =>
      q.eq("collection", SETTINGS_COLLECTION).eq("id", SETTINGS_ID),
    )
    .first();
  const value = (row?.value ?? {}) as Record<string, unknown>;
  return {
    folderId:
      typeof value.driveFolderId === "string" ? value.driveFolderId.trim() : "",
    folderName:
      typeof value.driveFolder === "string" ? value.driveFolder.trim() : "",
    destinationEmail:
      typeof value.driveDestinationEmail === "string"
        ? value.driveDestinationEmail.trim()
        : "",
  };
}

/** Read the stored Drive connection state, with its row id for patching. */
async function loadDriveState(
  ctx: any,
): Promise<{ rowId: unknown; state: DriveState | null }> {
  const row = await ctx.db
    .query("records")
    .withIndex("by_collection_id", (q: any) =>
      q.eq("collection", DRIVE_COLLECTION).eq("id", DRIVE_ID),
    )
    .first();
  return {
    rowId: row?._id ?? null,
    state: (row?.value as DriveState | undefined) ?? null,
  };
}

/** Write the Drive state row, inserting it the first time. */
async function saveDriveState(
  ctx: any,
  next: DriveState,
  rowId: unknown,
): Promise<void> {
  if (rowId) {
    await ctx.db.patch(rowId, { value: next });
    return;
  }
  await ctx.db.insert("records", {
    collection: DRIVE_COLLECTION,
    id: DRIVE_ID,
    value: next,
  });
}

/**
 * Connection + destination state for the Reports and Settings pages.
 *
 * Administrators only: it discloses which ministry keys exist and which Google
 * account they belong to. A non-admin gets an error rather than a partial
 * shape, because both mounting pages already hide the card from them.
 */
export const status = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);

    const [config, stored, token] = await Promise.all([
      loadFolderConfig(ctx),
      loadDriveState(ctx),
      loadStoredToken(ctx),
    ]);
    const state = stored.state;
    const account = state?.account ?? null;
    const hasEnvToken = !!process.env.GOOGLE_REFRESH_TOKEN;
    const missingKeys = missingCredentialKeys(hasEnvToken, token !== null);
    const scopes = token?.scopes ?? null;

    return {
      configured: missingKeys.length === 0,
      missingKeys,
      account,
      checkedAt: state?.checkedAt ?? null,
      checkError: state?.checkError ?? null,
      destinationEmail: config.destinationEmail,
      /** null until the connection has been verified once. */
      destinationMatchesAccount:
        account && config.destinationEmail
          ? account.trim().toLowerCase() ===
            config.destinationEmail.trim().toLowerCase()
          : null,
      folderName: config.folderName,
      folderId: config.folderId,
      lastUpload: state?.lastUpload ?? null,
      /**
       * Which connection uploads actually use. An app-obtained token wins,
       * because it is the newest deliberate action and the one Settings can
       * revoke; a token pasted in the Keys tab is tried second as a fallback
       * (see credentialCandidates in driveNode.ts).
       */
      credentialSource: (token
        ? "app"
        : hasEnvToken
          ? "environment"
          : null) as "environment" | "app" | null,
      /** Whether the Keys-tab token is still there as a backup. */
      hasEnvironmentToken: hasEnvToken,
      /** Forgotten from Settings: the app-obtained token, if there is one. */
      canDisconnect: token !== null,
      connectedWithApp: token !== null,
      scopes,
      /** False when the granted scope can't reach a folder a person made. */
      canUseExistingFolder: scopeAllowsExistingFolders(scopes),
      /** Keys missing for the in-app device-code connection. */
      deviceKeysMissing: missingDeviceKeys(),
      deviceReady: missingDeviceKeys().length === 0,
    };
  },
});

/**
 * The authorization gate the node action runs before it talks to Google.
 * Returns the caller's identity so the audit entry can name them.
 */
export const assertAdmin = internalQuery({
  args: {},
  handler: async (ctx) => {
    const authz = await requireAdmin(ctx);
    return { name: authz.name, email: authz.email };
  },
});

/** Destination folder + account, read by the node action. */
export const folderConfig = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await loadFolderConfig(ctx);
  },
});

/**
 * The app-obtained refresh token, for the node action.
 *
 * INTERNAL on purpose: it is a credential, so no client-facing function may
 * ever return it. Only node actions (which run server-side) call this.
 */
export const storedToken = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await loadStoredToken(ctx);
  },
});

/** The device-code handshake in flight, if any. */
export const pendingDevice = internalQuery({
  args: {},
  handler: async (ctx) => {
    const { pending } = await loadPendingDevice(ctx);
    return pending;
  },
});

/** Remember a handshake the Administrator has just started. */
export const savePendingDevice = internalMutation({
  args: {
    deviceCode: v.string(),
    userCode: v.string(),
    expiresAt: v.number(),
    interval: v.number(),
  },
  handler: async (ctx, args) => {
    const { rowId } = await loadPendingDevice(ctx);
    const value = {
      kind: "pending",
      deviceCode: args.deviceCode,
      userCode: args.userCode,
      expiresAt: args.expiresAt,
      interval: args.interval,
      obtainedAt: Date.now(),
    };
    if (rowId) {
      // The handshake row holds its fields directly (no `value` wrapper), so
      // a stale token can never be clobbered by a pending-code write.
      await ctx.db.patch(rowId, {
        kind: "pending",
        deviceCode: value.deviceCode,
        userCode: value.userCode,
        expiresAt: value.expiresAt,
        interval: value.interval,
      });
      return;
    }
    await ctx.db.insert(AUTH_COLLECTION, value);
  },
});

/** Forget the in-flight handshake (finished, cancelled, denied or expired). */
export const clearPendingDevice = internalMutation({
  args: {},
  handler: async (ctx) => {
    const { rowId } = await loadPendingDevice(ctx);
    if (rowId) await ctx.db.delete(rowId);
  },
});

/**
 * Store the refresh token the device flow just produced, and audit it.
 *
 * The handshake row is cleared in the same transaction, so an Administrator can
 * never see a "connected" state alongside a stale pending code.
 */
export const saveToken = internalMutation({
  args: {
    refreshToken: v.string(),
    clientId: v.string(),
    clientSecretKey: v.string(),
    scopes: v.optional(v.string()),
    account: v.optional(v.string()),
    byName: v.string(),
    byEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query(AUTH_COLLECTION)
      .withIndex("by_kind", (q: any) => q.eq("kind", "token"))
      .first();
    const fields = {
      kind: "token",
      refreshToken: args.refreshToken,
      clientId: args.clientId,
      clientSecretKey: args.clientSecretKey,
      scopes: args.scopes ?? "",
      obtainedAt: now,
    };
    if (existing) {
      await ctx.db.patch(existing._id, fields);
    } else {
      await ctx.db.insert(AUTH_COLLECTION, fields);
    }

    // A handshake that has just succeeded must not be replayed.
    const { rowId } = await loadPendingDevice(ctx);
    if (rowId) await ctx.db.delete(rowId);

    // Record the account on the drive row too, so the destination-mismatch
    // warning in Settings keeps working for the device flow.
    const { rowId: stateRowId, state } = await loadDriveState(ctx);
    await saveDriveState(
      ctx,
      {
        id: DRIVE_ID,
        account: args.account ?? state?.account ?? null,
        checkedAt: now,
        checkError: null,
        lastUpload: state?.lastUpload ?? null,
      },
      stateRowId,
    );

    const auditId = `audit-drive-connect-${now}`;
    await ctx.db.insert("records", {
      collection: "audit",
      id: auditId,
      value: {
        id: auditId,
        action: "GOOGLE DRIVE CONNECTED",
        module: "reports",
        actorName: args.byName,
        actorEmail: args.byEmail ?? null,
        memberId: null,
        recordId: null,
        timestamp: now,
        previous: null,
        next: null,
        reason: `Connected ${args.account ?? "a Google account"} to Steward for report uploads using a device code.${
          args.scopes ? ` Granted scope: ${args.scopes}.` : ""
        }`,
      },
    });
  },
});

/**
 * Forget the app-obtained Drive token (Administrator only).
 *
 * Only removes Steward's own copy — the grant stays in the Google account and
 * can be revoked there. Keys pasted in the Keys tab are untouched, since this
 * app cannot rewrite them.
 */
export const disconnect = mutation({
  args: {},
  handler: async (ctx) => {
    const authz = await requireAdmin(ctx);
    const row = await ctx.db
      .query(AUTH_COLLECTION)
      .withIndex("by_kind", (q: any) => q.eq("kind", "token"))
      .first();
    const hadToken = row !== null;
    if (row) await ctx.db.delete(row._id);

    const { rowId, state } = await loadDriveState(ctx);
    await saveDriveState(
      ctx,
      {
        id: DRIVE_ID,
        account: state?.account ?? null,
        checkedAt: state?.checkedAt ?? null,
        checkError: null,
        lastUpload: state?.lastUpload ?? null,
      },
      rowId,
    );

    const now = Date.now();
    const auditId = `audit-drive-disconnect-${now}`;
    await ctx.db.insert("records", {
      collection: "audit",
      id: auditId,
      value: {
        id: auditId,
        action: "GOOGLE DRIVE DISCONNECTED",
        module: "reports",
        actorName: authz.name ?? authz.email ?? "Administrator",
        actorEmail: authz.email,
        memberId: null,
        recordId: null,
        timestamp: now,
        previous: null,
        next: null,
        reason: hadToken
          ? "The Google Drive access Steward obtained in-app was removed. Reports can no longer be uploaded until it is connected again."
          : "No in-app Google Drive access was stored.",
      },
    });
    return { removed: hadToken };
  },
});

/**
 * Remember the result of a connection test. Called only by the node action
 * after it has authenticated as an Administrator.
 */
export const recordCheck = internalMutation({
  args: {
    account: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { rowId, state } = await loadDriveState(ctx);
    // A failed check keeps the previously verified account: the last *known*
    // identity is more useful to an Administrator than a blank field.
    await saveDriveState(
      ctx,
      {
        id: DRIVE_ID,
        account: args.account ?? state?.account ?? null,
        checkedAt: Date.now(),
        checkError: args.error ?? null,
        lastUpload: state?.lastUpload ?? null,
      },
      rowId,
    );
  },
});

/**
 * Record a completed upload and write the audit trail.
 *
 * The audit entry is written here (not in the action) so it shares a
 * transaction with the summary the UI reads — an upload can never be visible
 * in the UI without a matching audit entry.
 */
export const recordUpload = internalMutation({
  args: {
    filename: v.string(),
    fileId: v.string(),
    webLink: v.optional(v.string()),
    folderName: v.string(),
    account: v.optional(v.string()),
    /** Which connection carried it (see DriveUploadSummary.source). */
    source: v.optional(v.string()),
    byName: v.string(),
    byEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const { rowId, state } = await loadDriveState(ctx);
    const summary: DriveUploadSummary = {
      filename: args.filename,
      fileId: args.fileId,
      webLink: args.webLink ?? null,
      folderName: args.folderName,
      at: now,
      byName: args.byName,
      byEmail: args.byEmail ?? null,
      source: args.source ?? null,
    };
    await saveDriveState(
      ctx,
      {
        id: DRIVE_ID,
        account: args.account ?? state?.account ?? null,
        checkedAt: state?.checkedAt ?? null,
        checkError: state?.checkError ?? null,
        lastUpload: summary,
      },
      rowId,
    );

    const auditId = `audit-drive-upload-${now}`;
    await ctx.db.insert("records", {
      collection: "audit",
      id: auditId,
      value: {
        id: auditId,
        action: "REPORT UPLOADED TO GOOGLE DRIVE",
        module: "reports",
        actorName: args.byName,
        actorEmail: args.byEmail ?? null,
        memberId: null,
        recordId: args.fileId,
        timestamp: now,
        previous: null,
        next: null,
        reason: `${args.filename} uploaded to the "${args.folderName}" folder${
          args.account ? ` as ${args.account}` : ""
        }${args.webLink ? ` — ${args.webLink}` : ""}.${
          args.source === "environment"
            ? " The in-app Google connection was not usable, so the Keys-tab token carried this upload."
            : ""
        }`,
      },
    });
  },
});
