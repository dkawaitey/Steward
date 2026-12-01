/**
 * Per-user notification settings.
 *
 * Every signed-in account — not just Administrators — owns these choices, so
 * the Notifications page can be opened by anyone. Two things are configured
 * separately on purpose:
 *
 *   - the *device* toggle on the client (see lib/push.ts), because a push
 *     subscription belongs to one browser or installed app, and
 *   - the *events* kept here, which belong to the person. Turning an event off
 *     silences both its app notification and its email, wherever they happen to
 *     be signed in.
 *
 * SECURITY: both functions require a signed-in user and only ever touch that
 * user's own row — there is no argument for whose preferences to write.
 */

import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { firstName } from "./authz";
import {
  DEFAULT_NOTIFICATION_PREFS,
  describeNotificationPrefs,
  normalizeNotificationPrefs,
  type NotificationPrefs,
} from "./notificationCore";

/** The signed-in user's notification choices, plus what Steward can deliver. */
export const myNotificationPrefs = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError("You must be signed in to view notification settings.");
    }
    const row = await ctx.db
      .query("notificationPrefs")
      .withIndex("by_user", (q) => q.eq("userId", userId as unknown as string))
      .first();
    const user = await ctx.db.get(userId);
    return {
      events: row
        ? normalizeNotificationPrefs(row.events)
        : DEFAULT_NOTIFICATION_PREFS,
      email: user?.email ?? row?.email ?? null,
      saved: row !== null,
      updatedAt: row?.updatedAt ?? null,
      // What the deployment can actually deliver — needed to explain the state
      // of this page honestly, and not a secret.
      pushConfigured: !!(
        process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY
      ),
      emailConfigured: !!(
        process.env.BREVO_API_KEY && process.env.BREVO_EMAIL_FROM
      ),
    };
  },
});

/** Save the signed-in user's notification choices. */
export const saveNotificationPrefs = mutation({
  args: {
    events: v.object({
      duesReminders: v.boolean(),
      duesPayments: v.boolean(),
      submissions: v.boolean(),
      duesChanges: v.boolean(),
      reports: v.boolean(),
    }),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError("You must be signed in to change notification settings.");
    }
    const events: NotificationPrefs = normalizeNotificationPrefs(args.events);
    const user = await ctx.db.get(userId);
    const email = user?.email?.trim().toLowerCase() ?? null;

    const existing = await ctx.db
      .query("notificationPrefs")
      .withIndex("by_user", (q) => q.eq("userId", userId as unknown as string))
      .first();

    const fields = {
      userId: userId as unknown as string,
      ...(email ? { email } : {}),
      events,
      updatedAt: Date.now(),
    };
    if (existing) {
      await ctx.db.patch(existing._id, fields);
    } else {
      await ctx.db.insert("notificationPrefs", fields);
    }

    // Recorded like every other change, so an auditor can see when a role
    // stopped receiving an alert they were expected to act on.
    const now = Date.now();
    const auditId = `audit-notify-prefs-${now}-${userId}`;
    await ctx.db.insert("records", {
      collection: "audit",
      id: auditId,
      value: {
        id: auditId,
        action: "NOTIFICATION PREFERENCES UPDATED",
        module: "notifications",
        actorName: firstName(user?.name) ?? email ?? "Account holder",
        actorEmail: email,
        memberId: null,
        recordId: null,
        timestamp: now,
        previous: existing ? normalizeNotificationPrefs(existing.events) : null,
        next: events,
        reason: describeNotificationPrefs(events),
      },
    });

    return { events };
  },
});
