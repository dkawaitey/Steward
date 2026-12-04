/**
 * An in-memory Convex backend for the mutation tests in this folder.
 *
 * `convex-test` runs the real exported handlers against a mock database and
 * auth context, so the tests exercise the same authorization, writes and audit
 * entries a deployment would — no hand-written `ctx` stand-in involved.
 *
 * Only the modules a test calls need registering here; a handler that calls
 * another Convex function would need that module added too.
 */

import { defineTestApp } from "convex-test";

import * as data from "../data";
import schema from "../schema";

const app = defineTestApp({ schema });
const { api, createTest } = app.defineModules({ data });

export { api };

/** A fresh, empty backend. */
export function createBackend() {
  return createTest();
}

export type TestBackend = ReturnType<typeof createBackend>;

/** The signed-in Administrator every test writes with. */
export const ADMIN_EMAIL = "admin@steward.test";
const ADMIN_NAME = "Ama Admin";
const CLAIMED_AT = 1_700_000_000_000;

/**
 * A backend with an Administrator signed in.
 *
 * The account is the first-admin record, so `getUserAuthz` resolves it to the
 * Administrator role without needing a linked member profile. The identity
 * subject is the user row's id, which is what `getAuthUserId` reads back.
 */
export async function createAdminBackend() {
  const t = createBackend();
  const userId = await t.run(async (ctx) => {
    await ctx.db.insert("firstAdmin", {
      email: ADMIN_EMAIL,
      name: ADMIN_NAME,
      claimedAt: CLAIMED_AT,
    });
    return await ctx.db.insert("users", {
      email: ADMIN_EMAIL,
      name: ADMIN_NAME,
    });
  });

  return {
    t,
    asAdmin: t.withIdentity({
      subject: userId,
      email: ADMIN_EMAIL,
      name: ADMIN_NAME,
    }),
  };
}

/** Insert a member record into the store. */
export async function insertMember(
  t: TestBackend,
  value: Record<string, unknown>,
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("records", {
      collection: "members",
      id: String(value.id),
      value,
    });
  });
}

/**
 * A backend with a signed-in account that is linked to a member profile.
 *
 * `accountLinkedEmail` is what `getUserAuthz` follows from the account to the
 * member record, so this is the only way to resolve a role other than the
 * Administrator — and the linked profile's class is the caller's class scope.
 */
export async function createLinkedBackend(options: {
  email: string;
  name: string;
  className: string;
  leadershipPosition?: string;
  /** True for a position that also serves as Class Leader of its class. */
  alsoClassLeader?: boolean;
}) {
  const t = createBackend();
  const userId = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      email: options.email,
      name: options.name,
    });
    await ctx.db.insert("records", {
      collection: "members",
      id: `member-${options.email}`,
      value: {
        id: `member-${options.email}`,
        name: options.name,
        className: options.className,
        leadershipPosition: options.leadershipPosition ?? "Class Leader",
        alsoClassLeader: options.alsoClassLeader ?? false,
        membershipStatus: "active",
        accountLinkedEmail: options.email,
        deletedAt: null,
      },
    });
    return userId;
  });

  return {
    t,
    asUser: t.withIdentity({
      subject: userId,
      email: options.email,
      name: options.name,
    }),
  };
}
