import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { actorDisplayName, getUserAuthz } from "./authz";

/**
 * Client failure reporting — the hidden half of the error messages.
 *
 * The interface only ever shows one of three short verses (see
 * src/lib/error-messages.ts), so the reason a save, a push subscription or an
 * upload failed would otherwise disappear. This mutation appends that reason
 * to the audit trail as a `Client error` entry, which only roles holding the
 * audit-log module (Administrator, Auditor) can read. Any signed-in user may
 * report — a Member hitting a push failure has no other way to leave a trace.
 *
 * Throttling happens here, not just in the browser: an ordinary member can
 * call this mutation directly, and a device stuck in a retry loop would
 * otherwise write an entry every few seconds. Identical reports are collapsed
 * for ten minutes, each account is capped per hour, and the small bookkeeping
 * table is pruned as it is used.
 *
 * The caller is identified from the session, never from client-supplied actor
 * fields, and the free-text detail is length-capped.
 */
const MAX_MESSAGE = 2000;
const MAX_STACK = 2000;
const MAX_CONTEXT = 120;

/** One account may add at most this many distinct entries per rolling hour. */
const MAX_PER_WINDOW = 20;
const WINDOW_MS = 60 * 60 * 1000;
/** The same failure (context + message) is recorded once per this window. */
const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;
/** Bookkeeping rows older than this are deleted as new ones are written. */
const RETENTION_MS = 24 * 60 * 60 * 1000;
const PRUNE_BATCH = 25;

export const report = mutation({
  args: {
    context: v.string(),
    message: v.string(),
    stack: v.optional(v.string()),
  },
  handler: async (ctx, { context, message, stack }) => {
    // Throws "Not authenticated." for a signed-out caller; the client swallows
    // that so a report can never turn into a second visible failure.
    const authz = await getUserAuthz(ctx);
    const userId = String(authz.userId);

    const clean = (value: string) => value.replace(/\s+/g, " ").trim();
    const where = clean(context).slice(0, MAX_CONTEXT) || "Client";
    const what = clean(message).slice(0, MAX_MESSAGE) || "Unknown error";
    const trace = stack ? clean(stack).slice(0, MAX_STACK) : "";

    const now = Date.now();
    const recent = await ctx.db
      .query("errorReports")
      .withIndex("by_user_created", (q) =>
        q.eq("userId", userId).gte("createdAt", now - WINDOW_MS),
      )
      .collect();

    // A repeated identical failure is the same event, not a new one.
    const duplicate = recent.some(
      (row) =>
        row.context === where &&
        row.message === what &&
        row.createdAt >= now - DUPLICATE_WINDOW_MS,
    );
    if (duplicate || recent.length >= MAX_PER_WINDOW) {
      return { logged: false };
    }

    const id = `audit-error-${now}-${Math.random().toString(36).slice(2, 8)}`;

    await ctx.db.insert("records", {
      collection: "audit",
      id,
      value: {
        id,
        action: "Client error",
        module: "error-log",
        actorName: actorDisplayName(authz),
        actorEmail: authz.email,
        memberId: null,
        recordId: null,
        timestamp: now,
        previous: null,
        next: null,
        reason: trace ? `${where} — ${what}\n${trace}` : `${where} — ${what}`,
      },
    });

    await ctx.db.insert("errorReports", {
      userId,
      context: where,
      message: what,
      createdAt: now,
    });

    // Keep the bookkeeping table small without needing a cron job.
    const stale = await ctx.db
      .query("errorReports")
      .withIndex("by_user_created", (q) =>
        q.eq("userId", userId).lt("createdAt", now - RETENTION_MS),
      )
      .take(PRUNE_BATCH);
    for (const row of stale) {
      await ctx.db.delete(row._id);
    }

    return { logged: true };
  },
});
