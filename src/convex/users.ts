import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { mutation, query, QueryCtx } from "./_generated/server";
import { actorDisplayName, firstName, requireAdmin } from "./authz";

/**
 * Get the current signed in user. Returns null if the user is not signed in.
 * Usage: const signedInUser = await ctx.runQuery(api.authHelpers.currentUser);
 * THIS FUNCTION IS READ-ONLY. DO NOT MODIFY.
 */
export const currentUser = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);

    if (user === null) {
      return null;
    }

    return user;
  },
});

/**
 * Use this function internally to get the current user data. Remember to handle the null user case.
 * @param ctx
 * @returns
 */
export const getCurrentUser = async (ctx: QueryCtx) => {
  const userId = await getAuthUserId(ctx);
  if (userId === null) {
    return null;
  }
  return await ctx.db.get(userId);
};

/**
 * The account that was first to log in, if any. The first account is the
 * initial Administrator (client-enforced; see usePermissions).
 *
 * SECURITY: signed-in callers only — the bootstrap identity's email is not
 * public information and must not leak before authentication.
 */
export const getFirstAdmin = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const row = await ctx.db.query("firstAdmin").first();
    return row ?? null;
  },
});

/**
 * Atomically claim the "first account" title. Only the first caller wins;
 * every later caller receives the existing record unchanged.
 *
 * SECURITY FIX: The email is now read from the authenticated user's session
 * record, NOT accepted as a client-supplied argument.  This prevents a
 * malicious user from claiming first admin with an arbitrary email.
 */
export const claimFirstAdmin = mutation({
  args: { name: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError("You must be signed in to claim the first account.");
    }

    // Read the email from the user's session — never trust client input
    const user = await ctx.db.get(userId);
    const email = user?.email?.trim().toLowerCase();
    if (!email) {
      throw new ConvexError(
        "Your account must have a verified email address to become Administrator.",
      );
    }

    // Optional bootstrap hardening. When the deployment sets
    // BOOTSTRAP_ADMIN_EMAIL, only that address may claim the initial
    // Administrator, so the first stranger to sign in to a fresh deployment
    // cannot take over the system. Left unset, the first account to sign in
    // claims it (the documented first-run flow).
    const allowlisted = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
    if (allowlisted && allowlisted !== email) {
      throw new ConvexError(
        "This account is not the configured initial Administrator.",
      );
    }

    const existing = await ctx.db.query("firstAdmin").first();
    if (existing) return existing;

    const created = await ctx.db.insert("firstAdmin", {
      email,
      name: args.name?.trim() || user?.name || undefined,
      claimedAt: Date.now(),
    });
    const row = await ctx.db.get(created);
    if (!row)
      throw new ConvexError("Could not read back the first-account record.");

    // Audit the bootstrap so the Audit Log shows when (and to whom) the
    // initial Administrator was granted.
    const stamp = Date.now();
    await ctx.db.insert("records", {
      collection: "audit",
      id: `audit-first-admin-${stamp}`,
      value: {
        id: `audit-first-admin-${stamp}`,
        action: "Initial Administrator claimed",
        module: "settings",
        actorName: firstName(row.name) ?? email,
        actorEmail: email,
        memberId: null,
        recordId: null,
        timestamp: stamp,
        previous: null,
        next: null,
        reason: "First account to sign in becomes the initial Administrator.",
      },
    });

    return row;
  },
});  /**
 * All accounts that have ever logged in (id, email, name).
 * Used by the Administrator to link login accounts to member records.
 *
 * SECURITY FIX: Administrator-only.  Previously returned all user data
 * to any authenticated user, enabling information disclosure.
 */
export const listUsers = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];

    // Verify the caller is an Administrator
    const user = await ctx.db.get(userId);
    if (!user) return [];

    const email = user.email?.trim().toLowerCase();
    if (!email) return [];

    // Check first-admin status
    const firstAdmin = await ctx.db.query("firstAdmin").first();
    const isFirstAdmin =
      firstAdmin && firstAdmin.email.toLowerCase() === email;

    if (!isFirstAdmin) {
      // Check linked member's position
      const members = await ctx.db
        .query("records")
        .withIndex("by_collection", (q) => q.eq("collection", "members"))
        .collect();

      const linked = members.find((m) => {
        const v = m.value as Record<string, unknown>;
        return (
          typeof v.accountLinkedEmail === "string" &&
          v.accountLinkedEmail.trim().toLowerCase() === email
        );
      });

      const position = linked
        ? (linked.value as Record<string, unknown>).leadershipPosition
        : null;

      if (position !== "Administrator") {
        // Non-admin: return empty list (no user data exposed)
        return [];
      }
    }

    const users = await ctx.db.query("users").collect();
    return users.map((u) => ({
      id: u._id,
      email: u.email ?? null,
      name: u.name ?? null,
    }));
  },
});

/**
 * Permanently remove a login account — for the case where somebody signed in
 * by mistake (wrong email, a personal address, a test login) and the account
 * should not linger in the user list.
 *
 * What it does:
 *  1. Deletes the account's sessions, refresh tokens, verification codes and
 *     provider accounts, so the email can no longer access the app.
 *  2. Removes its web-push device subscriptions.
 *  3. Unlinks any member record that used this email as its login identity, so
 *     the member can be linked again to the right account later.
 *  4. Writes an audit entry recording who removed which email.
 *
 * SECURITY: Administrator-only, enforced server-side.
 *
 * Guards:
 *  - Administrators cannot remove the account they are signed in with, so a
 *    mistake can never lock the only admin out.
 *  - The initial Administrator account (the first account ever to sign in) is
 *    never removable — it is the system's bootstrap identity.
 */
export const removeUserAccount = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);

    if (args.userId === admin.userId) {
      throw new ConvexError(
        "You cannot remove the account you are currently signed in with.",
      );
    }

    const target = await ctx.db.get(args.userId);
    if (!target) {
      throw new ConvexError("That account no longer exists.");
    }

    const email = target.email?.trim().toLowerCase() ?? null;
    const name = target.name ?? null;

    // The first account is the initial Administrator — removing it would
    // orphan the system's bootstrap identity.
    const firstAdmin = await ctx.db.query("firstAdmin").first();
    if (firstAdmin && email && firstAdmin.email.toLowerCase() === email) {
      throw new ConvexError(
        "The initial Administrator account cannot be removed.",
      );
    }

    // ── Unlink any member record that used this identity ──
    let unlinkedMemberName: string | null = null;
    if (email) {
      const members = await ctx.db
        .query("records")
        .withIndex("by_collection", (q) => q.eq("collection", "members"))
        .collect();

      for (const row of members) {
        const value = row.value as Record<string, unknown>;
        if (
          typeof value.accountLinkedEmail === "string" &&
          value.accountLinkedEmail.trim().toLowerCase() === email
        ) {
          const next: Record<string, unknown> = { ...value };
          delete next.accountLinkedEmail;
          delete next.accountLinkedName;
          await ctx.db.patch(row._id, { value: next });
          if (typeof value.name === "string") unlinkedMemberName = value.name;
        }
      }
    }

    // ── Remove device push subscriptions for this account ──
    const subscriptions = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    for (const subscription of subscriptions) {
      await ctx.db.delete(subscription._id);
    }

    // ── Remove auth sessions and their refresh tokens ──
    const sessions = await ctx.db
      .query("authSessions")
      .withIndex("userId", (q) => q.eq("userId", args.userId))
      .collect();
    for (const session of sessions) {
      const tokens = await ctx.db
        .query("authRefreshTokens")
        .withIndex("sessionId", (q) => q.eq("sessionId", session._id))
        .collect();
      for (const token of tokens) {
        await ctx.db.delete(token._id);
      }
      await ctx.db.delete(session._id);
    }

    // ── Remove provider accounts and their pending verification codes ──
    const authAccounts = await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q) => q.eq("userId", args.userId))
      .collect();
    for (const account of authAccounts) {
      const codes = await ctx.db
        .query("authVerificationCodes")
        .withIndex("accountId", (q) => q.eq("accountId", account._id))
        .collect();
      for (const code of codes) {
        await ctx.db.delete(code._id);
      }
      await ctx.db.delete(account._id);
    }

    // ── Finally the user row itself ──
    await ctx.db.delete(args.userId);

    // ── Audit trail ──
    const label = email ?? name ?? String(args.userId);
    await ctx.db.insert("records", {
      collection: "audit",
      id: `audit-user-removed-${Date.now()}`,
      value: {
        id: `audit-user-removed-${Date.now()}`,
        action: "Login account removed",
        module: "settings",
        actorName: actorDisplayName(admin),
        actorEmail: admin.email,
        memberId: null,
        recordId: null,
        timestamp: Date.now(),
        previous: label,
        next: null,
        reason: unlinkedMemberName
          ? `Removed login account ${label}; unlinked from member ${unlinkedMemberName}.`
          : `Removed login account ${label}.`,
      },
    });

    return { email, name, unlinkedMemberName };
  },
});
