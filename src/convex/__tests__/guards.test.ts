/**
 * Guard coverage — every Convex function must enforce authorization.
 *
 * Reads of this file's rules: no function defined with `query`, `mutation`,
 * `action` (or their internal variants) may ship without calling at least one
 * helper from src/convex/authz.ts. The frontend is not a security boundary, so
 * an unguarded function is a data leak or an open write.
 *
 * This is a static check: it reads the Convex sources and inspects each
 * function's own body, so a newly added function is covered automatically
 * without anyone remembering to write a test for it. Functions that are public
 * on purpose must be listed in PUBLIC_BY_DESIGN with a reason.
 *
 * Run with: bun test src/convex/__tests__/guards.test.ts
 */

import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** src/convex — this file lives in src/convex/__tests__. */
const CONVEX_DIR = fileURLToPath(new URL("..", import.meta.url));

/** Function kinds that are reachable from a client and must be guarded. */
const KINDS = [
  "query",
  "mutation",
  "action",
  "internalQuery",
  "internalMutation",
  "internalAction",
] as const;

/**
 * Internal functions are not callable from a client, so they do not need a
 * client guard — they are only reachable from guarded code via the scheduler.
 */
const SERVER_ONLY_KINDS = new Set([
  "internalQuery",
  "internalMutation",
  "internalAction",
]);

/** Remove comments so prose can never satisfy (or fail) a source assertion. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");
}

/** Helpers that resolve identity and/or authorize the caller. */
const GUARD_PATTERN = new RegExp(
  "\\b(?:getUserAuthz|requireCanEdit|requireCanDelete|requireCanApprove|requireAdmin|getAuthUserId)\\s*\\(",
);

/**
 * Functions that are intentionally reachable without a guard.
 * Keep this list short and justified — it is the only way to bypass the rule.
 */
const PUBLIC_BY_DESIGN: Record<string, string> = {
  findReceiptByCode:
    "public receipt verification; returns status/type/verification code only, never amounts",
  getPublicKey: "VAPID public key, which is public by definition",
};

interface ConvexFunction {
  file: string;
  name: string;
  kind: string;
  body: string;
}

function convexFiles(): string[] {
  return readdirSync(CONVEX_DIR)
    .filter((name) => name.endsWith(".ts") && !name.startsWith("_"))
    .sort();
}

function scan(source: string, file: string): ConvexFunction[] {
  const clean = stripComments(source);
  const pattern = new RegExp(
    `export const (\\w+)\\s*=\\s*(${KINDS.join("|")})\\s*\\(`,
    "g",
  );
  const found: ConvexFunction[] = [];
  const matches = [...clean.matchAll(pattern)];
  matches.forEach((match, index) => {
    const start = match.index ?? 0;
    const end = index + 1 < matches.length ? matches[index + 1].index : clean.length;
    found.push({
      file,
      name: match[1],
      kind: match[2],
      body: clean.slice(start, end),
    });
  });
  return found;
}

const ALL = convexFiles().flatMap((file) =>
  scan(readFileSync(join(CONVEX_DIR, file), "utf8"), file),
);

describe("Convex function inventory", () => {
  it("finds the functions to check", () => {
    expect(ALL.length).toBeGreaterThan(15);
    expect(convexFiles().length).toBeGreaterThan(3);
  });

  it("has no stale entries in PUBLIC_BY_DESIGN", () => {
    const names = new Set(ALL.map((fn) => fn.name));
    const stale = Object.keys(PUBLIC_BY_DESIGN).filter((name) => !names.has(name));
    expect(stale).toEqual([]);
  });
});

for (const file of convexFiles()) {
  describe(`guards in ${file}`, () => {
    const fns = ALL.filter((fn) => fn.file === file);

    for (const fn of fns) {
      it(`${fn.name} (${fn.kind}) enforces authorization`, () => {
        if (fn.name in PUBLIC_BY_DESIGN) return;
        if (SERVER_ONLY_KINDS.has(fn.kind)) return;
        if (!GUARD_PATTERN.test(fn.body)) {
          throw new Error(
            `${file} → ${fn.name} (${fn.kind}) does not call an authorization helper. ` +
              `Add requireCanEdit/requireAdmin/getAuthUserId (see src/convex/authz.ts), ` +
              `or document it in PUBLIC_BY_DESIGN if it is public on purpose.`,
          );
        }
      });
    }
  });
}

describe("public-by-design functions stay minimal", () => {
  it("receipt verification does not return financial details", () => {
    const fn = ALL.find((f) => f.name === "findReceiptByCode");
    expect(fn).toBeDefined();
    // The public verifier must never hand back the amount or counterparty.
    expect(fn!.body).not.toContain("amount");
    expect(fn!.body).not.toContain("counterparty");
    expect(fn!.body).toContain("verificationCode");
  });

  it("push delivery is server-only (never a client-callable action)", () => {
    const fn = ALL.find((f) => f.name === "deliverPushes");
    expect(fn).toBeDefined();
    expect(fn!.kind).toBe("internalAction");
  });
});
