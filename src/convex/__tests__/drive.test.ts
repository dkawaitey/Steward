/**
 * Google Drive helpers.
 *
 * Two things matter most here: the folder query must survive (and never leak)
 * a folder name typed by an Administrator, and the folder resolution must
 * never end up empty — an upload with no parent lands loose in My Drive.
 */

import { describe, expect, it } from "bun:test";
import {
  DEFAULT_FOLDER_NAME,
  DEVICE_SCOPE,
  MAX_PDF_BYTES,
  authFailureMessage,
  checkPdfPayload,
  credentialCandidates,
  deviceFlowFailureMessage,
  escapeDriveQueryValue,
  firstWorkingAccessToken,
  folderQuery,
  getAccessToken,
  looksLikeFolderId,
  readDeviceChallenge,
  readDevicePollOutcome,
  readGoogleError,
  resolveFolderName,
  type GoogleCreds,
} from "../driveNode";
import { ConvexError } from "convex/values";
import {
  DRIVE_FILE_SCOPE,
  FULL_DRIVE_SCOPE,
  scopeAllowsExistingFolders,
} from "../drive";

describe("escapeDriveQueryValue", () => {
  it("escapes the quote that would end the Drive string literal", () => {
    expect(escapeDriveQueryValue("Finance Head's Reports")).toBe(
      "Finance Head\\'s Reports",
    );
  });

  it("escapes backslashes so a trailing escape cannot swallow the quote", () => {
    expect(escapeDriveQueryValue("back\\slash")).toBe("back\\\\slash");
    expect(escapeDriveQueryValue("trailing\\")).toBe("trailing\\\\");
  });

  it("cannot be used to inject an extra query clause", () => {
    const query = folderQuery("x' or name contains 'secrets");
    // Every quote inside the value is escaped, so only the four delimiters of
    // the two string literals survive — nothing extra can parse as a clause.
    const unescaped = query.replace(/\\'/g, "");
    expect(unescaped.match(/'/g)?.length).toBe(4);
    expect(query).toContain("x\\' or name contains \\'secrets");
    expect(query).toContain("mimeType = 'application/vnd.google-apps.folder'");
  });
});

describe("folderQuery", () => {
  it("looks only for live folders", () => {
    const query = folderQuery("Steward Reports");
    expect(query).toContain("name = 'Steward Reports'");
    expect(query).toContain("trashed = false");
  });
});

describe("looksLikeFolderId", () => {
  it("recognises a pasted Drive folder ID", () => {
    expect(looksLikeFolderId("1A2b3C4d5E6f7G8h9I0jKlMnOpQrStUv")).toBe(true);
  });

  it("treats a human folder name as a name", () => {
    expect(looksLikeFolderId("Steward Reports")).toBe(false);
    expect(looksLikeFolderId("StewardReports")).toBe(false);
    expect(looksLikeFolderId("")).toBe(false);
  });
});

describe("resolveFolderName", () => {
  it("falls back to a real folder so uploads are never loose in My Drive", () => {
    expect(resolveFolderName("")).toBe(DEFAULT_FOLDER_NAME);
    expect(resolveFolderName("   ")).toBe(DEFAULT_FOLDER_NAME);
    expect(resolveFolderName("  Finance  ")).toBe("Finance");
  });
});

describe("checkPdfPayload", () => {
  it("rejects an empty report", () => {
    expect(checkPdfPayload("")).toContain("empty");
    expect(checkPdfPayload("   ")).toContain("empty");
  });

  it("rejects a payload over the size limit", () => {
    const huge = "A".repeat(MAX_PDF_BYTES + 4);
    expect(checkPdfPayload(huge)).toContain("too large");
  });

  it("accepts a normal report", () => {
    expect(checkPdfPayload("JVBERi0xLjQK")).toBeNull();
  });
});

describe("readGoogleError", () => {
  it("reads Google's nested error message", () => {
    expect(
      readGoogleError({ error: { message: "Insufficient permissions" } }, 403),
    ).toBe("Insufficient permissions");
  });

  it("falls back to the status code when there is no message", () => {
    expect(readGoogleError(null, 500)).toBe("HTTP 500");
    expect(readGoogleError({ error: {} }, 404)).toBe("HTTP 404");
  });

  it("bounds the message so a huge body cannot flood the UI", () => {
    const message = readGoogleError({ error: { message: "x".repeat(5000) } }, 400);
    expect(message.length).toBe(300);
  });
});

describe("readDeviceChallenge", () => {
  it("reads the code, URL and polling pace Google returns", () => {
    const challenge = readDeviceChallenge(
      {
        device_code: "dev-code",
        user_code: "ABCD-EFGH",
        verification_url: "https://www.google.com/device",
        expires_in: 1800,
        interval: 5,
      },
      200,
    );
    expect("error" in challenge).toBe(false);
    if ("error" in challenge) return;
    expect(challenge.deviceCode).toBe("dev-code");
    expect(challenge.userCode).toBe("ABCD-EFGH");
    expect(challenge.verificationUrl).toBe("https://www.google.com/device");
    expect(challenge.expiresIn).toBe(1800);
    expect(challenge.interval).toBe(5);
  });

  it("accepts the RFC name verification_uri", () => {
    const challenge = readDeviceChallenge(
      { device_code: "d", user_code: "U", verification_uri: "https://example.test/device" },
      200,
    );
    if ("error" in challenge) throw new Error("should have parsed");
    expect(challenge.verificationUrl).toBe("https://example.test/device");
  });

  it("falls back to sane bounds when Google omits the timings", () => {
    const challenge = readDeviceChallenge(
      { device_code: "d", user_code: "U", expires_in: 0, interval: -1 },
      200,
    );
    if ("error" in challenge) throw new Error("should have parsed");
    expect(challenge.expiresIn).toBe(1800);
    expect(challenge.interval).toBe(5);
    expect(challenge.verificationUrl).toBe("https://www.google.com/device");
  });

  it("explains the client-type refusal instead of a bare error code", () => {
    // Google's real answer to a Web-application client ID, which is the one
    // mistake an Administrator can actually make here.
    const challenge = readDeviceChallenge(
      {
        error: "invalid_client",
        error_description:
          "Only clients of type 'TVs and Limited Input devices' can use this flow.",
      },
      401,
    );
    if (!("error" in challenge)) throw new Error("should have failed");
    expect(challenge.error).toContain("TVs and Limited Input devices");
    expect(challenge.error).toContain("GOOGLE_DEVICE_CLIENT_ID");
  });
});

describe("readDevicePollOutcome", () => {
  it("waits while the user is still typing the code", () => {
    expect(readDevicePollOutcome({ error: "authorization_pending" }, 428)).toEqual({
      kind: "pending",
      slowDown: false,
    });
  });

  it("honours Google's slow_down back-off", () => {
    expect(readDevicePollOutcome({ error: "slow_down" }, 403)).toEqual({
      kind: "pending",
      slowDown: true,
    });
  });

  it("collects the refresh token and scope on approval", () => {
    const outcome = readDevicePollOutcome(
      {
        access_token: "ya29.token",
        refresh_token: "1//refresh",
        scope: "https://www.googleapis.com/auth/drive",
      },
      200,
    );
    expect(outcome.kind).toBe("approved");
    if (outcome.kind !== "approved") return;
    expect(outcome.refreshToken).toBe("1//refresh");
    expect(outcome.accessToken).toBe("ya29.token");
    expect(scopeAllowsExistingFolders(outcome.scopes)).toBe(true);
  });

  it("refuses a grant with no refresh token rather than going quietly dead", () => {
    const outcome = readDevicePollOutcome({ access_token: "ya29.token" }, 200);
    expect(outcome.kind).toBe("failed");
    if (outcome.kind !== "failed") return;
    expect(outcome.message).toContain("no refresh token");
  });

  it("distinguishes a denial from a timeout", () => {
    expect(readDevicePollOutcome({ error: "access_denied" }, 403).kind).toBe(
      "denied",
    );
    expect(readDevicePollOutcome({ error: "expired_token" }, 400).kind).toBe(
      "expired",
    );
  });

  it("surfaces an unexpected failure with Google's wording", () => {
    const outcome = readDevicePollOutcome(
      { error: "internal_failure", error_description: "Something broke" },
      500,
    );
    expect(outcome.kind).toBe("failed");
    if (outcome.kind !== "failed") return;
    expect(outcome.message).toContain("Something broke");
  });
});

describe("deviceFlowFailureMessage", () => {
  it("names the OAuth client type the device flow requires", () => {
    const message = deviceFlowFailureMessage("invalid_client", 401);
    expect(message).toContain("TVs and Limited Input devices");
    expect(message).toContain("GOOGLE_DEVICE_CLIENT_ID");
    expect(message).toContain("GOOGLE_DEVICE_CLIENT_SECRET");
  });

  it("tells the Administrator to start again on a spent code", () => {
    expect(deviceFlowFailureMessage("invalid_grant")).toContain(
      "Start the connection again",
    );
  });
});

describe("DEVICE_SCOPE", () => {
  it("asks only for per-file access, which is all the device flow allows", () => {
    // Verified against Google: requesting auth/drive, drive.readonly,
    // drive.metadata.readonly or drive.appdata on the device endpoint all come
    // back as invalid_scope.
    expect(DEVICE_SCOPE).toBe(DRIVE_FILE_SCOPE);
    expect(scopeAllowsExistingFolders(DEVICE_SCOPE)).toBe(false);
  });

  it("explains an invalid_scope refusal instead of looping", () => {
    const message = deviceFlowFailureMessage("invalid_scope", 400);
    expect(message).toContain("drive.file");
    expect(message).toContain("configuration problem");
  });
});

describe("scopeAllowsExistingFolders", () => {
  it("allows it for the full Drive scope", () => {
    expect(scopeAllowsExistingFolders(FULL_DRIVE_SCOPE)).toBe(true);
  });

  it("refuses it for the narrow drive.file scope", () => {
    expect(scopeAllowsExistingFolders(DRIVE_FILE_SCOPE)).toBe(false);
  });

  it("stays quiet when the scopes are unknown", () => {
    // A hand-minted token may not disclose its scopes; a false warning is
    // worse than none.
    expect(scopeAllowsExistingFolders(null)).toBe(true);
  });

  it("reads the full scope out of a multi-scope grant", () => {
    expect(
      scopeAllowsExistingFolders(`${DRIVE_FILE_SCOPE} ${FULL_DRIVE_SCOPE}`),
    ).toBe(true);
  });
});

describe("credentialCandidates", () => {
  const stored = (overrides: Record<string, unknown> = {}) => ({
    refreshToken: "app-token",
    clientId: "app-client",
    clientSecretKey: "GOOGLE_DEVICE_CLIENT_SECRET",
    ...overrides,
  }) as { refreshToken: string; clientId: string; clientSecretKey: string };

  const envSecrets = (key: string) =>
    key === "GOOGLE_DEVICE_CLIENT_SECRET" ? "app-secret" : undefined;

  it("prefers the app-obtained token, keeping the Keys tab as a fallback", () => {
    const candidates = credentialCandidates({
      environment: {
        clientId: "env-client",
        clientSecret: "env-secret",
        refreshToken: "env-token",
      },
      stored: stored(),
      secretFor: envSecrets,
    });
    expect(candidates.map((c) => c.source)).toEqual(["app", "environment"]);
    expect(candidates[0].clientSecret).toBe("app-secret");
  });

  it("uses the Keys tab alone when nothing is stored in the app", () => {
    const candidates = credentialCandidates({
      environment: {
        clientId: "env-client",
        clientSecret: "env-secret",
        refreshToken: "env-token",
      },
      stored: null,
      secretFor: envSecrets,
    });
    expect(candidates.map((c) => c.source)).toEqual(["environment"]);
  });

  it("skips a stored token whose client secret is missing", () => {
    // A refresh token is useless without the client that issued it.
    const candidates = credentialCandidates({
      environment: {},
      stored: stored({ clientSecretKey: "NOT_SET" }),
      secretFor: envSecrets,
    });
    expect(candidates).toEqual([]);
  });

  it("skips a half-configured Keys tab", () => {
    const candidates = credentialCandidates({
      environment: { clientId: "env-client", refreshToken: "env-token" },
      stored: null,
      secretFor: envSecrets,
    });
    expect(candidates).toEqual([]);
  });

  it("never offers the same credential twice", () => {
    const candidates = credentialCandidates({
      environment: {
        clientId: "app-client",
        clientSecret: "app-secret",
        refreshToken: "app-token",
      },
      stored: stored(),
      secretFor: envSecrets,
    });
    expect(candidates).toHaveLength(1);
    expect(candidates[0].source).toBe("app");
  });
});

describe("firstWorkingAccessToken", () => {
  const app: GoogleCreds = {
    source: "app",
    clientId: "app-client",
    clientSecret: "app-secret",
    refreshToken: "app-token",
  };
  const environment: GoogleCreds = {
    source: "environment",
    clientId: "env-client",
    clientSecret: "env-secret",
    refreshToken: "env-token",
  };
  const rejected = () => {
    throw new ConvexError("Google rejected the saved access. The refresh token has expired or been revoked.");
  };

  it("uses the first connection when it works", async () => {
    const tried: string[] = [];
    const result = await firstWorkingAccessToken([app, environment], async (creds) => {
      tried.push(creds.source);
      return "access-token";
    });
    expect(result).toEqual({ token: "access-token", source: "app" });
    // The fallback is never even asked.
    expect(tried).toEqual(["app"]);
  });

  it("falls back to the Keys-tab token when the app connection is rejected", async () => {
    const tried: { source: string; clientId: string }[] = [];
    const result = await firstWorkingAccessToken([app, environment], async (creds) => {
      tried.push({ source: creds.source, clientId: creds.clientId });
      if (creds.source === "app") rejected();
      return "env-access-token";
    });
    expect(result).toEqual({ token: "env-access-token", source: "environment" });
    // Both were tried, in order, each with its own client pair — a refresh
    // token is only valid with the client that issued it.
    expect(tried).toEqual([
      { source: "app", clientId: "app-client" },
      { source: "environment", clientId: "env-client" },
    ]);
  });

  it("survives a missing client secret by moving to the next candidate", async () => {
    const result = await firstWorkingAccessToken([app, environment], async (creds) => {
      if (creds.clientSecret !== "env-secret") rejected();
      return "env-access-token";
    });
    expect(result.source).toBe("environment");
  });

  it("does not fall back when Google could not be reached at all", async () => {
    // A network failure would fail identically for the second token, and
    // blaming the credentials would send an Administrator down the wrong path.
    const calls: string[] = [];
    let caught: unknown = null;
    try {
      await firstWorkingAccessToken([app, environment], async (creds) => {
        calls.push(creds.source);
        throw new TypeError("fetch failed");
      });
    } catch (error) {
      caught = error;
    }
    expect(calls).toEqual(["app"]);
    expect(caught).toBeInstanceOf(TypeError);
  });

  it("passes Google's own answer through when there is only one connection", async () => {
    let caught: unknown = null;
    try {
      await firstWorkingAccessToken([app], async () => rejected());
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConvexError);
    expect((caught as ConvexError<string>).data).toContain("expired or been revoked");
  });

  it("names both connections when every one of them is rejected", async () => {
    let caught: unknown = null;
    try {
      await firstWorkingAccessToken([app, environment], async () => rejected());
    } catch (error) {
      caught = error;
    }
    const message = String((caught as ConvexError<string>).data);
    expect(message).toContain("the in-app connection");
    expect(message).toContain("the Keys tab token");
  });

  it("reports a configuration problem when there is nothing to try", async () => {
    let caught: unknown = null;
    try {
      await firstWorkingAccessToken([], async () => "unused");
    } catch (error) {
      caught = error;
    }
    expect(String((caught as ConvexError<string>).data)).toContain(
      "Google Drive is not connected yet",
    );
  });
});

/**
 * The same fallback, driven through the real request path with a stubbed
 * Google token endpoint: the app connection is told its token was revoked and
 * the Keys-tab connection answers with a working token. This is the upload's
 * own credential resolution, so it proves an upload would proceed.
 */
describe("getAccessToken (fallback through the real request path)", () => {
  const ENV_KEYS = [
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_REFRESH_TOKEN",
    "GOOGLE_DEVICE_CLIENT_SECRET",
  ] as const;

  it("carries on with the Keys-tab token when the app connection is rejected", async () => {
    const saved = new Map<string, string | undefined>();
    for (const key of ENV_KEYS) saved.set(key, process.env[key]);
    process.env.GOOGLE_CLIENT_ID = "env-client";
    process.env.GOOGLE_CLIENT_SECRET = "env-secret";
    process.env.GOOGLE_REFRESH_TOKEN = "env-token";
    process.env.GOOGLE_DEVICE_CLIENT_SECRET = "app-secret";

    const realFetch = globalThis.fetch;
    const attempts: { clientId: string; refreshToken: string }[] = [];
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      const params = new URLSearchParams(String(init.body));
      attempts.push({
        clientId: params.get("client_id") ?? "",
        refreshToken: params.get("refresh_token") ?? "",
      });
      if (params.get("client_id") === "app-client") {
        // Google's answer to a revoked / expired refresh token.
        return new Response(JSON.stringify({ error: "invalid_grant" }), {
          status: 400,
        });
      }
      return new Response(JSON.stringify({ access_token: "env-access-token" }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    try {
      const result = await getAccessToken({
        runQuery: async () => ({
          refreshToken: "app-token",
          clientId: "app-client",
          clientSecretKey: "GOOGLE_DEVICE_CLIENT_SECRET",
          scopes: "https://www.googleapis.com/auth/drive.file",
          obtainedAt: 1,
        }),
      });
      expect(result).toEqual({ token: "env-access-token", source: "environment" });
      expect(attempts).toEqual([
        { clientId: "app-client", refreshToken: "app-token" },
        { clientId: "env-client", refreshToken: "env-token" },
      ]);
    } finally {
      globalThis.fetch = realFetch;
      for (const key of ENV_KEYS) {
        const value = saved.get(key);
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});

describe("authFailureMessage", () => {
  it("explains a revoked or expired refresh token", () => {
    const message = authFailureMessage("invalid_grant: Bad Request");
    expect(message).toContain("expired or been revoked");
    expect(message).not.toContain("different OAuth client");
  });

  it("explains a token minted by a different OAuth client", () => {
    // This is Google's wording when the token came from the Playground's own
    // client instead of the ministry's, and it is the one case where telling
    // the Administrator to re-mint the token is the actual fix.
    const message = authFailureMessage("unauthorized_client: Unauthorized");
    expect(message).toContain("different OAuth client");
    expect(message).toContain("Use your own OAuth credentials");
  });

  it("passes an unrecognised failure through verbatim", () => {
    expect(authFailureMessage("backend error")).toBe(
      "Google refused the connection: backend error",
    );
  });
});
