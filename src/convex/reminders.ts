/**
 * Scheduled dues reminders.
 *
 * Steward can only reach members while somebody has the app open, so the
 * ministry's reminders are also driven by the deployment itself: `crons.ts`
 * fires this mutation every Monday and Thursday morning. It re-derives from
 * the records who still owes for the current period and fans out to every
 * reachable channel — an app notification for members with notifications on
 * and an email for every owing member with an address on file.
 *
 * Deliberate choices:
 *   - SMS is NOT sent automatically. Brevo bills per message, so bulk SMS
 *     stays a manual decision from the Dues page.
 *   - Each member's own notification settings are honoured: an event switched
 *     off on the Notifications page is skipped on every channel.
 *   - The run is idempotent per day: if the scheduler ever replays the job,
 *     nobody receives the same reminder twice.
 *   - The figures quoted are recomputed here from the ledger, never taken
 *     from a client, so the amount in the email is always the recorded one.
 *
 * SECURITY: `internalMutation` — not callable from a client. A public trigger
 * would let any signed-in caller blast email to the whole ministry.
 */

import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  AUTOMATION_COLLECTION,
  AUTOMATION_ID,
  computeOwing,
  currentPeriod,
  deliverableEmail,
  duesAmountForPeriod,
  loadDuesPayments,
  loadMembers,
  loadSettings,
  memberByEmail,
  periodLabel,
  resolveMinistryName,
  utcDayKey,
  type AutomationRecord,
} from "./duesCore";
import { renderDuesReminderEmail } from "./emailTemplates";
import { deviceLabel } from "./pushCore";
import {
  notificationPrefsIndex,
  preferenceAddress,
  wantsNotification,
} from "./notificationCore";

interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
  title: string;
  body: string;
  url: string;
  memberName?: string;
  device?: string;
}

interface EmailTarget {
  to: string;
  toName?: string;
  subject: string;
  text: string;
  html: string;
}

export const runWeeklyDuesReminders = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const period = currentPeriod(now);
    const settings = await loadSettings(ctx);
    const members = await loadMembers(ctx);
    const payments = await loadDuesPayments(ctx);
    const dueAmount = duesAmountForPeriod(settings, period);

    // One automatic run per day, even if the deployment replays a job.
    const existing = await ctx.db
      .query("records")
      .withIndex("by_collection_id", (q) =>
        q.eq("collection", AUTOMATION_COLLECTION).eq("id", AUTOMATION_ID),
      )
      .first();
    const previous = (existing?.value as AutomationRecord | undefined) ?? null;
    if (previous && utcDayKey(previous.ranAt) === utcDayKey(now)) {
      return {
        skipped: true,
        period,
        ranAt: previous.ranAt,
        owingMembers: previous.owingMembers,
        pushes: previous.pushes,
        emails: previous.emails,
      };
    }

    const owing = computeOwing(members, payments, period, dueAmount);
    const ministry = resolveMinistryName(settings);
    const instructions = settings?.paymentInstructions?.trim() ?? "";
    const label = periodLabel(period);

    // Notify the owing members' own devices. A device is linked to a member
    // through the account email, the same link that grants system access.
    const owingIds = new Set(owing.map((o) => o.id));
    // The member records themselves, so a preference filed under a login
    // address can be found from the owing entry's member id.
    const memberById = new Map(members.map((m) => [m.id, m]));
    const prefs = notificationPrefsIndex(
      await ctx.db.query("notificationPrefs").collect(),
    );
    const subscriptions = await ctx.db.query("pushSubscriptions").collect();
    const pushes: PushTarget[] = [];
    for (const sub of subscriptions) {
      const member = memberByEmail(members, sub.email);
      if (!member?.id || !owingIds.has(member.id)) continue;
      if (!wantsNotification(prefs, sub.email, "duesReminders")) continue;
      pushes.push({
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
        title: `${ministry} — Dues reminder`,
        body: `${label} dues are outstanding.${instructions ? ` ${instructions}` : ""}`,
        url: "/dashboard/dues",
        memberName: member.name || sub.email || "Unknown member",
        device: deviceLabel(sub.userAgent, sub.endpoint),
      });
    }

    // The same owing members are reachable by email when they have one.
    const emails: EmailTarget[] = [];
    for (const member of owing) {
      const email = deliverableEmail(member.email);
      if (!email) continue;
      if (
        !wantsNotification(
          prefs,
          preferenceAddress(
            memberById.get(member.id)?.accountLinkedEmail,
            member.email,
          ),
          "duesReminders",
        )
      ) {
        continue;
      }
      emails.push({
        to: email,
        toName: member.name,
        ...renderDuesReminderEmail({
          memberName: member.name || "member",
          ministry,
          periodLabel: label,
          dueAmount,
          paid: member.paid,
          outstanding: member.outstanding,
          ...(instructions ? { instructions } : {}),
        }),
      });
    }

    if (pushes.length > 0) {
      await ctx.scheduler.runAfter(0, internal.pushNode.deliverPushes, {
        pushes,
        source: `${label} dues reminders (scheduled)`,
        actorName: "Steward (scheduled)",
      });
    }
    if (emails.length > 0) {
      await ctx.scheduler.runAfter(0, internal.brevoNode.deliverMessages, {
        emails,
        sms: [],
        source: `${label} dues reminders (scheduled)`,
        actorName: "Steward (scheduled)",
      });
    }

    // Record the run so Settings can show that the schedule is live. The audit
    // entry is only written when something actually went out, so a quiet week
    // doesn't flood the audit log twice a week.
    const summary: AutomationRecord = {
      id: AUTOMATION_ID,
      period,
      ranAt: now,
      owingMembers: owing.length,
      pushes: pushes.length,
      emails: emails.length,
    };
    if (existing) {
      await ctx.db.patch(existing._id, { value: summary });
    } else {
      await ctx.db.insert("records", {
        collection: AUTOMATION_COLLECTION,
        id: AUTOMATION_ID,
        value: summary,
      });
    }

    if (pushes.length > 0 || emails.length > 0) {
      const auditId = `audit-auto-reminders-${now}`;
      await ctx.db.insert("records", {
        collection: "audit",
        id: auditId,
        value: {
          id: auditId,
          action: "AUTOMATIC DUES REMINDERS SENT",
          module: "dues",
          actorName: "Steward (scheduled)",
          actorEmail: null,
          memberId: null,
          recordId: null,
          timestamp: now,
          previous: null,
          next: null,
          reason: `${label}: ${emails.length} email(s) and ${pushes.length} app notification(s) queued for ${owing.length} member(s) with outstanding dues.`,
        },
      });
    }

    return { skipped: false, ...summary };
  },
});
