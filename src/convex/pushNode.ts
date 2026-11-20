"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { api } from "./_generated/api";
import webpush from "web-push";

/**
 * Node-runtime delivery for Steward push notifications.
 *
 * Called via ctx.scheduler.runAfter from mutations — must NEVER throw,
 * because errors in scheduled actions are invisible to the caller.
 * Instead, return a result object with error information.
 *
 * SECURITY: `internalAction`, never a client-callable action. Making it public
 * would let any caller push arbitrary notifications to arbitrary endpoints
 * under the ministry's VAPID identity.
 */
export const deliverPushes = internalAction({
  args: {
    pushes: v.array(
      v.object({
        endpoint: v.string(),
        p256dh: v.string(),
        auth: v.string(),
        title: v.string(),
        body: v.string(),
        url: v.string(),
      }),
    ),
  },
  handler: async (ctx, { pushes }) => {
    const publicKey = process.env.VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;

    // Missing VAPID keys — don't throw, report the problem.
    if (!publicKey || !privateKey) {
      console.error(
        "[steward] deliverPushes: VAPID keys not configured (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY). " +
          "An Administrator needs to add them in the app Keys tab.",
      );
      return {
        sent: 0,
        total: pushes.length,
        error:
          "Push notifications are not configured — VAPID keys are missing. An Administrator needs to add VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in the app Keys tab.",
      };
    }

    if (pushes.length === 0) {
      return { sent: 0, total: 0, error: null };
    }

    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || "mailto:steward@gethsemane-ym.org",
      publicKey,
      privateKey,
    );

    const dead: string[] = [];
    let sent = 0;
    let lastError: string | null = null;

    for (const p of pushes) {
      try {
        await webpush.sendNotification(
          { endpoint: p.endpoint, keys: { p256dh: p.p256dh, auth: p.auth } },
          JSON.stringify({ title: p.title, body: p.body, url: p.url }),
          { TTL: 60 * 60 * 24 },
        );
        sent++;
      } catch (error: unknown) {
        const code = (error as { statusCode?: number })?.statusCode;
        const msg = (error as { message?: string })?.message || String(error);
        if (code === 404 || code === 410) {
          dead.push(p.endpoint);
        } else {
          lastError = `Push delivery failed (HTTP ${code ?? "?"}): ${msg}`;
          console.error("[steward] deliverPushes:", lastError);
        }
      }
    }

    // Prune dead subscriptions via a mutation (action can't write DB directly).
    if (dead.length > 0) {
      try {
        await ctx.runMutation(api.push.cleanupDeadSubscriptions, {
          endpoints: dead,
        });
      } catch (cleanupErr) {
        console.error("[steward] cleanupDeadSubscriptions failed:", cleanupErr);
      }
    }

    return { sent, total: pushes.length, error: lastError };
  },
});
