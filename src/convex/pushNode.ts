"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { api, internal } from "./_generated/api";
import webpush from "web-push";
import { deviceLabel, type DeliveryEntry } from "./pushCore";

/**
 * Node-runtime delivery for Steward push notifications.
 *
 * Called via ctx.scheduler.runAfter from mutations — must NEVER throw,
 * because errors in scheduled actions are invisible to the caller.
 * Instead, return a result object with error information.
 *
 * Reminders and announcements are also written to the audit trail (through
 * the `logDelivery` internal mutation): one line per device naming the member
 * the device belongs to, the device, and whether the push service accepted it.
 * That gives a leader an answer to "who actually got the reminder?" and the
 * failures the Audit Log's resend button works from. Two kinds of send stay
 * out of that trail: a notice the caller marks `quiet`, and devices the push
 * service reports as gone (404/410), which are pruned instead. Recording a
 * member's dues does not mark its notice quiet, so the push outcome sits next
 * to the receipt email in the delivery log.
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
        /** The member this device belongs to, for the delivery log. */
        memberName: v.optional(v.string()),
        /** e.g. "Chrome · Android"; derived from the endpoint when absent. */
        device: v.optional(v.string()),
      }),
    ),
    /** What triggered this batch, e.g. "2026-11 dues reminders (scheduled)". */
    source: v.optional(v.string()),
    /** Who to attribute the audit entry to. */
    actorName: v.optional(v.string()),
    /** True when this batch retries devices that failed earlier. */
    resend: v.optional(v.boolean()),
    /**
     * Deliver without writing an audit entry, for a notice aimed at one member
     * (e.g. their own payment receipt) rather than a reminder or announcement.
     */
    quiet: v.optional(v.boolean()),
  },
  handler: async (ctx, { pushes, source, actorName, resend, quiet }) => {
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
    const results: DeliveryEntry[] = [];
    let sent = 0;
    let lastError: string | null = null;

    for (const p of pushes) {
      const memberName = p.memberName?.trim() || "Unknown member";
      const device = p.device?.trim() || deviceLabel(null, p.endpoint);
      try {
        await webpush.sendNotification(
          { endpoint: p.endpoint, keys: { p256dh: p.p256dh, auth: p.auth } },
          JSON.stringify({ title: p.title, body: p.body, url: p.url }),
          { TTL: 60 * 60 * 24 },
        );
        sent++;
        results.push({
          memberName,
          device,
          endpoint: p.endpoint,
          status: "delivered",
        });
      } catch (error: unknown) {
        const code = (error as { statusCode?: number })?.statusCode;
        const msg = (error as { message?: string })?.message || String(error);
        if (code === 404 || code === 410) {
          dead.push(p.endpoint);
          results.push({
            memberName,
            device,
            endpoint: p.endpoint,
            status: "removed",
            error: `HTTP ${code}`,
          });
        } else {
          lastError = `Push delivery failed (HTTP ${code ?? "?"}): ${msg}`;
          console.error("[steward] deliverPushes:", lastError);
          results.push({
            memberName,
            device,
            endpoint: p.endpoint,
            status: "failed",
            error: `HTTP ${code ?? "?"}: ${msg}`.slice(0, 200),
          });
        }
      }
    }

    // Write the per-device outcome to the audit trail. Best effort: a logging
    // problem must never turn into a "delivery failed" for the caller.
    //
    // Devices the push service no longer recognises (404/410) are left out:
    // the subscription is pruned below, and a dead endpoint is not an outcome
    // a leader can act on, so it would only clutter the log.
    if (quiet !== true) {
      try {
        await ctx.runMutation(internal.push.logDelivery, {
          source: source?.trim() || "Push notifications",
          actorName: actorName?.trim() || "Steward (scheduled)",
          entries: results.filter((entry) => entry.status !== "removed"),
          message: {
            title: pushes[0].title,
            body: pushes[0].body,
            url: pushes[0].url,
          },
          resend: resend === true,
        });
      } catch (logErr) {
        console.error("[steward] logDelivery failed:", logErr);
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
