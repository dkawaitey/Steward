/**
 * Submission notification triggers — server-side.
 *
 * These mutations are called AFTER the client-side submission operations
 * (submitSubmission / acceptSubmission / rejectSubmission) complete. They
 * live in Convex so the delivery is a server-side scheduler call, not a
 * fire-and-forget client promise that can be lost on navigation.
 *
 * The recipient list is computed entirely from the database:
 *  - submissionSubmitted → Treasurer, Finance Head, Administrator
 *  - submissionAccepted  → Class Leader of that class
 *  - submissionRejected  → Class Leader of that class (with reason)
 *
 * Each recipient is reached twice: a device notification for those who have
 * enabled them, and a branded email (see emailTemplates.ts) for every
 * recipient with an address on file. The email path needs no device opt-in,
 * so a reviewer who never installed the app still hears about a submission.
 *
 * Both channels honour the recipient's "Class submissions" setting, so an
 * account that switched the event off is left alone on every device — the
 * submission itself is unaffected and stays visible in the app.
 */

import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { mutation } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  canHoldClassLeaderDuties,
  isClassLeaderPosition,
  isReviewerPosition,
} from "./authz";
import {
  deliverableEmail,
  loadSettings,
  periodLabel,
  resolveMinistryName,
} from "./duesCore";
import {
  renderSubmissionEmail,
  type SubmissionEvent,
} from "./emailTemplates";
import {
  notificationPrefsIndex,
  preferenceAddress,
  wantsNotification,
  type NotificationPrefs,
} from "./notificationCore";

/* ------------------------------------------------------------------ */
/* Shared helpers (same as push.ts, kept separate for clarity)         */
/* ------------------------------------------------------------------ */

interface MemberRecord {
  id?: string;
  name?: string;
  className?: string;
  leadershipPosition?: string;
  accountLinkedEmail?: string | null;
  email?: string;
  alsoClassLeader?: boolean;
  /** Set when the member sits in the recycle bin. */
  deletedAt?: number | null;
}

interface EmailTarget {
  to: string;
  toName?: string;
  subject: string;
  text: string;
  html: string;
}

import { deviceLabel } from "./pushCore";

interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
  title: string;
  body: string;
  url: string;
  /** The member the device belongs to, so the delivery log can name them. */
  memberName?: string;
  /** e.g. "Chrome · Android"; derived from the endpoint when absent. */
  device?: string;
}

/**
 * Check if a member is a class leader for the given class.
 * Matches both dedicated Class Leaders and dual-role members
 * (e.g. Administrator who also serves as Class Leader of their class).
 *
 * Positions are compared through normalizePosition (authz.ts), so imported
 * records that store "admin"/"classLeader" are recognised as well.
 */
function isClassLeaderFor(member: MemberRecord, className: string): boolean {
  if (!member.className || member.className !== className) return false;
  if (isClassLeaderPosition(member.leadershipPosition)) return true;
  // Any position that may carry Class Leader duties (the finance offices and
  // Secretary / Organizer / Evangelism Coordinator) counts when flagged.
  return member.alsoClassLeader === true && canHoldClassLeaderDuties(member.leadershipPosition);
}

/** Check if a member holds an org-level reviewer role (Admin, Finance Head, Treasurer). */
function isReviewerRole(member: MemberRecord): boolean {
  return isReviewerPosition(member.leadershipPosition);
}

async function getMembers(ctx: any): Promise<MemberRecord[]> {
  const rows = await ctx.db
    .query("records")
    .withIndex("by_collection", (q: any) => q.eq("collection", "members"))
    .collect();
  return rows.map((r: { value: unknown }) => r.value as MemberRecord);
}

/**
 * Match a push subscription email to a member record.
 * Tries accountLinkedEmail first (the canonical link), then falls back
 * to the member's regular email field so dual-role members whose accounts
 * haven't been formally linked can still receive notifications.
 */
function memberByEmail(members: MemberRecord[], email?: string | null) {
  if (!email) return null;
  const needle = email.trim().toLowerCase();
  // 1. Prefer the explicit account link
  const byLinked = members.find(
    (m) =>
      m.accountLinkedEmail &&
      m.accountLinkedEmail.trim().toLowerCase() === needle,
  );
  if (byLinked) return byLinked;
  // 2. Fall back to the member's own email field
  return (
    members.find(
      (m) => m.email && m.email.trim().toLowerCase() === needle,
    ) ?? null
  );
}

/** Find class leaders for a given class from a list of members. */
function findClassLeaders(members: MemberRecord[], className: string): MemberRecord[] {
  return members.filter((m) => isClassLeaderFor(m, className));
}

/**
 * Schedule push delivery via the node action and return diagnostic info.
 * Uses await (not void) so the mutation waits for the scheduler to confirm
 * the action was accepted. Errors in scheduling are propagated; errors in
 * the action itself are captured in the returned error field.
 */
async function schedulePush(
  ctx: any,
  pushes: PushTarget[],
): Promise<{ queued: number; vapidConfigured: boolean; error?: string }> {
  // Pre-check VAPID keys before scheduling.
  const vapidConfigured = !!(
    process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY
  );
  if (!vapidConfigured) {
    console.error(
      "[steward] submissions.schedulePush: VAPID keys not configured.",
    );
    return {
      queued: 0,
      vapidConfigured: false,
      error:
        "VAPID keys are not configured. An Administrator needs to add VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in the app Keys tab.",
    };
  }
  if (pushes.length === 0) {
    return { queued: 0, vapidConfigured: true };
  }
  // Schedule async delivery — await so we know the scheduler accepted it.
  try {
    await ctx.scheduler.runAfter(0, internal.pushNode.deliverPushes, {
      pushes,
      // The notification's own title names the event in the delivery log.
      source: pushes[0]?.title ?? "Submission notification",
      actorName: "Steward (submission alert)",
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[steward] submissions.schedulePush: scheduler error:", msg);
    return { queued: 0, vapidConfigured: true, error: `Scheduling failed: ${msg}` };
  }
  return { queued: pushes.length, vapidConfigured: true };
}

/**
 * Schedule branded email delivery for the same notice. Best-effort by design:
 * a mail configuration problem must never fail the submission itself — the
 * underlying action reports its own errors instead of throwing.
 */
async function scheduleEmails(
  ctx: any,
  emails: EmailTarget[],
  source: string,
  actorName = "Steward (submission alert)",
): Promise<number> {
  if (emails.length === 0) return 0;
  try {
    await ctx.scheduler.runAfter(0, internal.brevoNode.deliverMessages, {
      emails,
      sms: [],
      source,
      actorName,
    });
    return emails.length;
  } catch (error) {
    console.error(
      "[steward] submissions.scheduleEmails: scheduler error:",
      error instanceof Error ? error.message : String(error),
    );
    return 0;
  }
}

/** The address Steward should write to for a member, if there is one. */
function emailAddressFor(member: MemberRecord): string | null {
  return deliverableEmail(member.accountLinkedEmail) ?? deliverableEmail(member.email);
}

/** Load every saved notification choice once, indexed by address. */
async function loadNotificationPrefs(ctx: any): Promise<Map<string, NotificationPrefs>> {
  return notificationPrefsIndex(
    await ctx.db.query("notificationPrefs").collect(),
  );
}

/**
 * One branded email per reachable recipient, deduplicated by address.
 *
 * Device notifications skip the person who triggered the event, but email does
 * not: the message is the written record of the event ("we received your
 * submission", "you accepted Millison's collection"), so the actor keeps a copy
 * in their inbox. In a ministry where the reviewer is also the person who
 * submitted — one Administrator doing both jobs — that copy is the only
 * notification the event can produce.
 */
async function buildSubmissionEmails(
  ctx: any,
  recipients: MemberRecord[],
  prefs: Map<string, NotificationPrefs>,
  options: {
    event: SubmissionEvent;
    className: string;
    period: string;
    amount: number;
    submittedBy?: string;
    reason?: string;
  },
): Promise<EmailTarget[]> {
  const ministry = resolveMinistryName(await loadSettings(ctx));
  const label = periodLabel(options.period);
  const emails: EmailTarget[] = [];
  const seen = new Set<string>();

  for (const member of recipients) {
    if (member.deletedAt) continue;
    const address = emailAddressFor(member);
    if (!address) continue;
    const key = address.toLowerCase();
    if (seen.has(key)) continue;
    if (
      !wantsNotification(
        prefs,
        preferenceAddress(member.accountLinkedEmail, address),
        "submissions",
      )
    ) {
      continue;
    }
    seen.add(key);
    emails.push({
      to: address,
      ...(member.name ? { toName: member.name } : {}),
      ...renderSubmissionEmail({
        ministry,
        event: options.event,
        className: options.className,
        periodLabel: label,
        amount: options.amount,
        ...(options.submittedBy ? { submittedBy: options.submittedBy } : {}),
        ...(options.reason ? { reason: options.reason } : {}),
        ...(member.name ? { recipientName: member.name } : {}),
        ...(member.leadershipPosition
          ? { recipientRole: member.leadershipPosition }
          : {}),
      }),
    });
  }
  return emails;
}

/* ------------------------------------------------------------------ */
/* Trigger mutations                                                   */
/* ------------------------------------------------------------------ */

/**
 * Called after a Class Leader submits a draft for review.
 * Notifies Treasurer, Finance Head, and Administrator devices.
 */
export const submissionSubmitted = mutation({
  args: {
    className: v.string(),
    period: v.string(),
    submittedAmount: v.number(),
    submittedBy: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not signed in");

    const members = await getMembers(ctx);
    const prefs = await loadNotificationPrefs(ctx);
    const subs = await ctx.db.query("pushSubscriptions").collect();
    const pushes: PushTarget[] = [];

    for (const sub of subs) {
      // Skip the caller's own device
      if (sub.userId === (userId as unknown as string)) continue;

      const member = memberByEmail(members, sub.email);
      if (!member || !member.leadershipPosition || !isReviewerRole(member)) {
        continue;
      }
      if (!wantsNotification(prefs, sub.email, "submissions")) continue;

      pushes.push({
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
        title: "New submission awaiting review",
        body: `${args.submittedBy} submitted ${args.className} Class — GHS ${(args.submittedAmount / 100).toFixed(2)} for ${args.period}.`,
        url: "/dashboard/submissions",
        memberName: member.name || sub.email || "Unknown member",
        device: deviceLabel(sub.userAgent, sub.endpoint),
      });
    }

    // Every reviewer with an address on file is emailed too, whether or not
    // they have a device subscribed.
    const emails = await buildSubmissionEmails(
      ctx,
      members.filter((m) => isReviewerRole(m)),
      prefs,
      {
        event: "submitted",
        className: args.className,
        period: args.period,
        amount: args.submittedAmount,
        submittedBy: args.submittedBy,
      },
    );

    const result = await schedulePush(ctx, pushes);
    const emailCount = await scheduleEmails(
      ctx,
      emails,
      `Submission submitted — ${args.className} Class — ${args.period}`,
    );
    return {
      ...result,
      emails: emailCount,
      totalSubscriptions: subs.length,
      matchingRecipients: pushes.length,
    };
  },
});

/**
 * Called after the Treasurer/Finance Head/Admin accepts a submission.
 * Notifies the Class Leader of that class.
 */
export const submissionAccepted = mutation({
  args: {
    className: v.string(),
    period: v.string(),
    submittedAmount: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not signed in");

    const members = await getMembers(ctx);
    const prefs = await loadNotificationPrefs(ctx);
    const subs = await ctx.db.query("pushSubscriptions").collect();
    const pushes: PushTarget[] = [];

    // Find all class leaders for this class
    const classLeaders = findClassLeaders(members, args.className);
    const classLeaderIds = new Set(classLeaders.map((m) => m.id));

    for (const sub of subs) {
      // A Class Leader's own device is notified even when they reviewed the
      // submission themselves (dual-role reviewer), so the decision reaches
      // them on every channel they enabled.
      const member = memberByEmail(members, sub.email);
      if (!member || !isClassLeaderFor(member, args.className)) {
        continue;
      }
      if (!wantsNotification(prefs, sub.email, "submissions")) continue;

      pushes.push({
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
        title: `Submission accepted — ${args.className} Class`,
        body: `Your ${args.className} Class submission for ${args.period} (GHS ${(args.submittedAmount / 100).toFixed(2)}) has been accepted.`,
        url: "/dashboard/submissions",
        memberName: member.name || sub.email || "Unknown member",
        device: deviceLabel(sub.userAgent, sub.endpoint),
      });
    }

    // Check if the caller is one of the class leaders (self-accept scenario)
    const callerUser = await ctx.db.get(userId);
    const callerEmail = callerUser?.email?.trim().toLowerCase();
    const callerIsClassLeader = callerEmail
      ? classLeaders.some(
          (m) =>
            (m.accountLinkedEmail && m.accountLinkedEmail.trim().toLowerCase() === callerEmail) ||
            (m.email && m.email.trim().toLowerCase() === callerEmail),
        )
      : false;

    const emails = await buildSubmissionEmails(ctx, classLeaders, prefs, {
      event: "accepted",
      className: args.className,
      period: args.period,
      amount: args.submittedAmount,
    });

    const result = await schedulePush(ctx, pushes);
    const emailCount = await scheduleEmails(
      ctx,
      emails,
      `Submission accepted — ${args.className} Class — ${args.period}`,
    );
    return {
      ...result,
      emails: emailCount,
      totalSubscriptions: subs.length,
      matchingRecipients: pushes.length,
      classLeaderCount: classLeaderIds.size,
      callerIsClassLeader,
    };
  },
});

/**
 * Called after the Treasurer/Finance Head/Admin rejects a submission.
 * Notifies the Class Leader of that class with the rejection reason.
 */
export const submissionRejected = mutation({
  args: {
    className: v.string(),
    period: v.string(),
    submittedAmount: v.number(),
    rejectionReason: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not signed in");

    const members = await getMembers(ctx);
    const prefs = await loadNotificationPrefs(ctx);
    const subs = await ctx.db.query("pushSubscriptions").collect();
    const pushes: PushTarget[] = [];

    // Find all class leaders for this class
    const classLeaders = findClassLeaders(members, args.className);
    const classLeaderIds = new Set(classLeaders.map((m) => m.id));

    for (const sub of subs) {
      // Same as acceptance: the Class Leader's own device is included when
      // they reviewed the submission themselves.
      const member = memberByEmail(members, sub.email);
      if (!member || !isClassLeaderFor(member, args.className)) {
        continue;
      }
      if (!wantsNotification(prefs, sub.email, "submissions")) continue;

      pushes.push({
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
        title: `Submission rejected — ${args.className} Class`,
        body: `Your ${args.className} Class submission for ${args.period} was rejected. Reason: ${args.rejectionReason}`,
        url: "/dashboard/submissions",
        memberName: member.name || sub.email || "Unknown member",
        device: deviceLabel(sub.userAgent, sub.endpoint),
      });
    }

    // The rejection reason travels with the email, so the Class Leader has the
    // full explanation even if they never open the app.
    const emails = await buildSubmissionEmails(ctx, classLeaders, prefs, {
      event: "rejected",
      className: args.className,
      period: args.period,
      amount: args.submittedAmount,
      reason: args.rejectionReason,
    });

    const result = await schedulePush(ctx, pushes);
    const emailCount = await scheduleEmails(
      ctx,
      emails,
      `Submission rejected — ${args.className} Class — ${args.period}`,
    );
    return {
      ...result,
      emails: emailCount,
      totalSubscriptions: subs.length,
      matchingRecipients: pushes.length,
      classLeaderCount: classLeaderIds.size,
    };
  },
});
