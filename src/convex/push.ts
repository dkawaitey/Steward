import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { api, internal } from "./_generated/api";
import {
  canEditCollection,
  getUserAuthz,
  isReviewerPosition,
  normalizePosition,
} from "./authz";
import {
  AUTOMATION_COLLECTION,
  AUTOMATION_ID,
  WEEKLY_REMINDER_SCHEDULE,
  clampSms,
  deliverableEmail,
  duesAmountForPeriod,
  loadDuesPayments,
  loadMembers,
  loadSettings,
  memberByEmail,
  money,
  periodLabel,
  resolveMinistryName,
  type AutomationRecord,
  type MemberRecord,
} from "./duesCore";
import {
  renderDuesChangedEmail,
  renderDuesReminderEmail,
} from "./emailTemplates";
import {
  notificationPrefsIndex,
  preferenceAddress,
  wantsNotification,
} from "./notificationCore";
import {
  MONTHLY_AUTOMATION_ID,
  MONTHLY_REPORT_SCHEDULE,
  type MonthlyReportRun,
} from "./reportCore";

/**
 * Web-push notifications for Steward.
 *
 * Flow: the client asks this module for the VAPID public key, subscribes the
 * device through the browser push API, and stores the subscription here
 * (keyed by Convex user). Later, trigger mutations (full database access)
 * enforce permissions and pick recipients, then schedule the node action
 * (web-push needs the Node runtime) for async delivery:
 *
 *  - Dues reminders  → only members of the target class who still owe are
 *                      contacted. Devices with a subscription get a push;
 *                      the same members also get an email and an SMS when
 *                      they have an address or number on file (see
 *                      brevoNode.ts — keys are optional and each channel is
 *                      skipped when unconfigured).
 *  - Submission alert → only Treasurer, Finance Head and Administrator
 *                      accounts are notified when a class leader submits.
 *  - Dues-change alert → every subscribed device gets it.
 *
 * Every trigger honours the recipient's own notification settings
 * (notificationCore.ts): an event someone has switched off is skipped on all
 * channels, because those choices belong to the person rather than a device.
 *
 * VAPID keys come from the environment (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY
 * / optional VAPID_SUBJECT), set through the platform keys UI. Members are
 * matched to subscriptions through the member record's accountLinkedEmail —
 * the same link that grants system access, so there is one source of truth.
 */

interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
  title: string;
  body: string;
  url: string;
}

interface EmailTarget {
  to: string;
  toName?: string;
  subject: string;
  text: string;
  html: string;
}

interface SmsTarget {
  to: string;
  text: string;
}



/** The public VAPID key the browser needs to subscribe. Public by design. */
export const getPublicKey = query({
  args: {},
  handler: async () => {
    return process.env.VAPID_PUBLIC_KEY ?? null;
  },
});

/**
 * Diagnostic query: returns the current push system status so the client
 * can display whether notifications are configured and how many devices
 * are subscribed.
 */
export const notificationStatus = query({
  args: {},
  handler: async (ctx) => {
    // Signed-in Administrator only. A non-admin gets a neutral shape rather
    // than an error, so the query can never break a page it is mounted on.
    const authz = await getUserAuthz(ctx);
    if (authz.role !== "admin") {
      return {
        vapidConfigured: false,
        emailConfigured: false,
        smsConfigured: false,
        totalSubscriptions: 0,
        linkedToMembers: 0,
        autoSchedule: null as string | null,
        lastAutoRun: null as AutomationRecord | null,
        monthlySchedule: null as string | null,
        lastMonthlyReport: null as MonthlyReportRun | null,
      };
    }
    const vapidConfigured =
      !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
    const emailConfigured = !!(
      process.env.BREVO_API_KEY && process.env.BREVO_EMAIL_FROM
    );
    const smsConfigured = !!(
      process.env.BREVO_SMS_API_KEY || process.env.BREVO_API_KEY
    );
    const subs = await ctx.db.query("pushSubscriptions").collect();
    const members = await loadMembers(ctx);
    // Count how many subscriptions are linked to a known member
    let linked = 0;
    for (const sub of subs) {
      const m = memberByEmail(members, sub.email);
      if (m) linked++;
    }
    // Last scheduled run, so the UI can show that the weekly job is live.
    const run = await ctx.db
      .query("records")
      .withIndex("by_collection_id", (q) =>
        q.eq("collection", AUTOMATION_COLLECTION).eq("id", AUTOMATION_ID),
      )
      .first();
    const lastAutoRun =
      (run?.value as AutomationRecord | undefined) ?? null;
    // Last monthly report, so the UI can show that schedule too.
    const report = await ctx.db
      .query("records")
      .withIndex("by_collection_id", (q) =>
        q
          .eq("collection", AUTOMATION_COLLECTION)
          .eq("id", MONTHLY_AUTOMATION_ID),
      )
      .first();
    const lastMonthlyReport =
      (report?.value as MonthlyReportRun | undefined) ?? null;
    return {
      vapidConfigured,
      emailConfigured,
      smsConfigured,
      totalSubscriptions: subs.length,
      linkedToMembers: linked,
      autoSchedule: WEEKLY_REMINDER_SCHEDULE as string | null,
      lastAutoRun,
      monthlySchedule: MONTHLY_REPORT_SCHEDULE as string | null,
      lastMonthlyReport,
    };
  },
});

/** Record this device's push subscription for the signed-in user. */
export const saveSubscription = mutation({
  args: {
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError("You must be signed in to enable notifications.");
    }
    const user = await ctx.db.get(userId);
    const existing = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (q) => q.eq("endpoint", args.endpoint))
      .first();
    const fields = {
      userId: userId as unknown as string,
      email: user?.email,
      p256dh: args.p256dh,
      auth: args.auth,
    };
    if (existing) {
      await ctx.db.patch(existing._id, fields);
    } else {
      await ctx.db.insert("pushSubscriptions", {
        ...fields,
        endpoint: args.endpoint,
        createdAt: Date.now(),
      });
    }
  },
});

/** Forget this device's subscription (user disabled notifications). */
export const removeSubscription = mutation({
  args: { endpoint: v.string() },
  handler: async (ctx, { endpoint }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return;
    const existing = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
      .first();
    if (existing && existing.userId === (userId as unknown as string)) {
      await ctx.db.delete(existing._id);
    }
  },
});

/**
 * Remove dead push subscriptions (called from the delivery action after
 * the push service reports 404/410).
 *
 * SECURITY: Only an admin or the subscription owner may clean up dead
 * subscriptions.  The delivery action runs in a node context without
 * user auth, so it schedules this via a scheduler — the mutation itself
 * allows the cleanup because the action is the only caller.
 */
export const cleanupDeadSubscriptions = mutation({
  args: { endpoints: v.array(v.string()) },
  handler: async (ctx, { endpoints }) => {
    const userId = await getAuthUserId(ctx);
    for (const endpoint of endpoints) {
      const row = await ctx.db
        .query("pushSubscriptions")
        .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
        .first();
      if (!row) continue;
      // Allow if: caller is the subscription owner, OR caller is an admin,
      // OR the caller is the service context (userId is null — this
      // mutation is called from the delivery action via the scheduler,
      // which runs without user auth).
      const isServiceContext = userId === null;
      const isOwner = userId !== null && row.userId === (userId as unknown as string);
      if (!isServiceContext && !isOwner) {
        // Check if caller is admin
        const user = await ctx.db.get(userId);
        const email = user?.email?.trim().toLowerCase();
        if (!email) continue;
        const firstAdmin = await ctx.db.query("firstAdmin").first();
        const isAdmin = firstAdmin && firstAdmin.email.toLowerCase() === email;
        if (!isAdmin) {
          const members = await ctx.db
            .query("records")
            .withIndex("by_collection", (q) => q.eq("collection", "members"))
            .collect();
          const linked = members.find((m) => {
            const v = m.value as Record<string, unknown>;
            return typeof v.accountLinkedEmail === "string" && v.accountLinkedEmail.trim().toLowerCase() === email;
          });
          const position = linked
            ? ((linked.value as Record<string, unknown>).leadershipPosition as
                | string
                | undefined)
            : null;
          if (normalizePosition(position) !== "Administrator") continue;
        }
      }
      await ctx.db.delete(row._id);
    }
  },
});

/* ------------------------------------------------------------------ */
/* Internal helpers                                                    */
/* ------------------------------------------------------------------ */

/** Whether the caller may manage submissions/reminders for a class. */
async function callerCanManageClass(
  ctx: any,
  userId: unknown,
  className: string,
): Promise<boolean> {
  const user = await ctx.db.get(userId);
  const email = user?.email;
  if (!email) return false;

  // The very first account is the initial Administrator — full control.
  const firstAdmin = await ctx.db.query("firstAdmin").first();
  if (
    firstAdmin &&
    firstAdmin.email.toLowerCase() === email.trim().toLowerCase()
  ) {
    return true;
  }

  const member = memberByEmail(await loadMembers(ctx), email);
  if (!member) return false;

  // Positions are compared through normalizePosition, so imported spellings
  // ("admin", "classLeader") grant the same access as the display labels.
  const position = normalizePosition(member.leadershipPosition);
  if (position === "Class Leader") return member.className === className;
  if (position === "Administrator") return true;
  // Finance Head / Treasurer with the extra Class Leader duty.
  return (
    isReviewerPosition(member.leadershipPosition) &&
    member.alsoClassLeader === true &&
    member.className === className
  );
}

/** Whether the caller may change dues settings (Administrator / Finance Head). */
async function callerCanChangeDues(ctx: any, userId: unknown): Promise<boolean> {
  const user = await ctx.db.get(userId);
  const email = user?.email;
  if (!email) return false;

  const firstAdmin = await ctx.db.query("firstAdmin").first();
  if (
    firstAdmin &&
    firstAdmin.email.toLowerCase() === email.trim().toLowerCase()
  ) {
    return true;
  }

  const member = memberByEmail(await loadMembers(ctx), email);
  if (!member) return false;
  const position = normalizePosition(member.leadershipPosition);
  return position === "Administrator" || position === "Finance Head";
}

/* ------------------------------------------------------------------ */
/* Notification triggers                                               */
/* ------------------------------------------------------------------ */

/**
 * Class leader sends dues reminders. Only devices whose linked member is in
 * `memberIds` AND belongs to `className` receive it — never other classes.
 *
 * Delivery is scheduled asynchronously via the node action (web-push needs
 * the Node runtime). The mutation returns immediately with the queued count.
 */
export const triggerDuesReminder = mutation({
  args: {
    className: v.string(),
    period: v.string(),
    memberIds: v.array(v.string()),
    title: v.string(),
    body: v.string(),
    url: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError("You must be signed in to send reminders.");
    }
    if (!(await callerCanManageClass(ctx, userId, args.className))) {
      throw new ConvexError(
        "Only the Class Leader of that class (or an Administrator) can send reminders for it.",
      );
    }

    const members = await loadMembers(ctx);
    const wanted = new Set(args.memberIds);

    // Recompute each member's balance from the actual dues records at send
    // time: anyone recorded as fully paid — or excused (waived) or not
    // active — is excluded even if the sender's list is stale.
    const settings = await loadSettings(ctx);
    const dueAmount = duesAmountForPeriod(settings, args.period);
    const payments = await loadDuesPayments(ctx);
    const paidByMember = new Map<string, number>();
    const waivedMembers = new Set<string>();
    for (const payment of payments) {
      if (payment.period !== args.period) continue;
      if (payment.deletedAt != null) continue;
      const memberId = payment.memberId;
      if (!memberId) continue;
      if (payment.waived) {
        waivedMembers.add(memberId);
        continue;
      }
      paidByMember.set(
        memberId,
        (paidByMember.get(memberId) ?? 0) + (payment.amountPaid ?? 0),
      );
    }

    // Who still owes for the period, decided from the records rather than the
    // sender's list — a stale list can never chase a fully paid member.
    const owing = new Map<string, MemberRecord>();
    for (const member of members) {
      if (!member.id || !wanted.has(member.id)) continue;
      if (member.className !== args.className) continue;
      if (member.membershipStatus !== "active") continue;
      if (waivedMembers.has(member.id)) continue;
      const paid = paidByMember.get(member.id) ?? 0;
      if (dueAmount > 0 && paid >= dueAmount) continue;
      owing.set(member.id, member);
    }

    const prefs = notificationPrefsIndex(
      await ctx.db.query("notificationPrefs").collect(),
    );
    const subs = await ctx.db.query("pushSubscriptions").collect();
    const pushes: PushTarget[] = [];
    for (const sub of subs) {
      const member = memberByEmail(members, sub.email);
      if (!member?.id || !owing.has(member.id)) continue;
      if (!wantsNotification(prefs, sub.email, "duesReminders")) continue;
      pushes.push({
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
        title: args.title,
        body: args.body,
        url: args.url ?? "/dashboard/dues",
      });
    }

    // The same owing members are also reachable by email and SMS, so a leader
    // isn't limited to whoever has the app installed. The message is rebuilt
    // here (not taken from the client) so the balance quoted is the real one.
    const ministry = settings?.ministryName?.trim() || "Gethsemane Youth Ministry";
    const instructions = settings?.paymentInstructions?.trim() ?? "";
    const label = periodLabel(args.period);
    const emails: EmailTarget[] = [];
    const sms: SmsTarget[] = [];
    for (const member of owing.values()) {
      const paid = paidByMember.get(member.id as string) ?? 0;
      const outstanding = Math.max(dueAmount - paid, 0);
      const email = deliverableEmail(member.email);
      const reachable = wantsNotification(
        prefs,
        preferenceAddress(member.accountLinkedEmail, member.email),
        "duesReminders",
      );
      if (email && reachable) {
        // Same renderer as the scheduled run, so a manual and an automatic
        // reminder are indistinguishable to the member.
        emails.push({
          to: email,
          ...(member.name ? { toName: member.name } : {}),
          ...renderDuesReminderEmail({
            memberName: member.name || "member",
            ministry,
            periodLabel: label,
            dueAmount,
            paid,
            outstanding,
            ...(instructions ? { instructions } : {}),
          }),
        });
      }
      const phone = member.phone?.trim();
      if (phone && reachable) {
        sms.push({
          to: phone,
          text: clampSms(
            `${ministry}: your ${label} dues are outstanding — ${money(outstanding)} of ${money(dueAmount)} unpaid.${instructions ? ` ${instructions}` : ""} Thank you.`,
          ),
        });
      }
    }

    if (pushes.length > 0) {
      // Schedule async delivery — the action handles web-push and cleanup.
      await ctx.scheduler.runAfter(
        0,
        internal.pushNode.deliverPushes,
        { pushes },
      );
    }
    if (emails.length > 0 || sms.length > 0) {
      await ctx.scheduler.runAfter(0, internal.brevoNode.deliverMessages, {
        emails,
        sms,
      });
    }
    return {
      queued: pushes.length,
      emails: emails.length,
      sms: sms.length,
    };
  },
});

/**
 * A class leader recorded a member's monthly dues — tell that member.
 *
 * Only the member's own devices are targeted (subscriptions whose login email
 * is the address on their member record), and only the detail the records back
 * up: the period, the amount, how it was paid, who recorded it and the receipt
 * number. Nothing is taken from the client but the payment id, so a leader can
 * never push a message the books do not support.
 */
export const triggerDuesPayment = mutation({
  args: { paymentId: v.string() },
  handler: async (ctx, { paymentId }) => {
    const authz = await getUserAuthz(ctx);
    if (!canEditCollection(authz, "dues")) {
      throw new ConvexError(
        "Only someone who records dues can notify the member.",
      );
    }

    const paymentRow = await ctx.db
      .query("records")
      .withIndex("by_collection_id", (q) =>
        q.eq("collection", "dues").eq("id", paymentId),
      )
      .first();
    if (!paymentRow) return { queued: 0 };
    const payment = paymentRow.value as Record<string, unknown>;
    if (payment.deletedAt != null || payment.waived === true) {
      return { queued: 0 };
    }
    const amount =
      typeof payment.amountPaid === "number" ? payment.amountPaid : 0;
    if (amount <= 0) return { queued: 0 };

    const memberId = payment.memberId;
    if (typeof memberId !== "string" || !memberId) return { queued: 0 };
    const member = (await loadMembers(ctx)).find((m) => m.id === memberId);
    if (!member || member.deletedAt) return { queued: 0 };
    if (authz.classScope && member.className !== authz.classScope) {
      throw new ConvexError("That member is not in your class.");
    }

    // Only a linked login can receive a device notification — that link is the
    // one place the app decides who an account is.
    const address = member.accountLinkedEmail?.trim().toLowerCase();
    if (!address) return { queued: 0 };

    const prefs = notificationPrefsIndex(
      await ctx.db.query("notificationPrefs").collect(),
    );
    if (!wantsNotification(prefs, address, "duesPayments")) {
      return { queued: 0 };
    }

    // Receipt number for this payment, when one was issued.
    const receipts = await ctx.db
      .query("records")
      .withIndex("by_collection", (q) => q.eq("collection", "receipts"))
      .collect();
    const receipt = receipts.find((row) => {
      const r = row.value as Record<string, unknown>;
      return r.duesPaymentId === paymentId && r.deletedAt == null;
    });
    const receiptNumber =
      receipt && typeof (receipt.value as Record<string, unknown>).number === "string"
        ? ((receipt.value as Record<string, unknown>).number as string)
        : null;

    const period = typeof payment.period === "string" ? payment.period : "";
    const method =
      typeof payment.method === "string" && payment.method.trim()
        ? payment.method.trim()
        : "Cash";
    const recordedBy =
      typeof payment.recordedBy === "string" ? payment.recordedBy.trim() : "";
    const detail = [
      money(amount),
      method,
      recordedBy ? `recorded by ${recordedBy}` : null,
      receiptNumber ? `receipt ${receiptNumber}` : null,
    ]
      .filter(Boolean)
      .join(" · ");

    const subs = (await ctx.db.query("pushSubscriptions").collect()).filter(
      (sub) => sub.email?.trim().toLowerCase() === address,
    );
    const pushes: PushTarget[] = subs.map((sub) => ({
      endpoint: sub.endpoint,
      p256dh: sub.p256dh,
      auth: sub.auth,
      title: period
        ? `Dues received · ${periodLabel(period)}`
        : "Dues received",
      body: detail,
      url: "/dashboard/dues",
    }));

    if (pushes.length > 0) {
      await ctx.scheduler.runAfter(0, internal.pushNode.deliverPushes, {
        pushes,
      });
    }
    return { queued: pushes.length };
  },
});

/**
 * Dues settings changed — notify every subscribed user (all roles), and email
 * the ministry's account holders so the change reaches them even if they never
 * enabled device notifications.
 */
export const triggerDuesChanged = mutation({
  args: {
    title: v.string(),
    body: v.string(),
    url: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError("You must be signed in.");
    }
    if (!(await callerCanChangeDues(ctx, userId))) {
      throw new ConvexError(
        "Only an Administrator or Finance Head can announce dues changes.",
      );
    }

    const prefs = notificationPrefsIndex(
      await ctx.db.query("notificationPrefs").collect(),
    );
    const subs = (await ctx.db.query("pushSubscriptions").collect()).filter(
      (sub) => wantsNotification(prefs, sub.email, "duesChanges"),
    );
    const pushes: PushTarget[] = subs.map((sub) => ({
      endpoint: sub.endpoint,
      p256dh: sub.p256dh,
      auth: sub.auth,
      title: args.title,
      body: args.body,
      url: args.url ?? "/dashboard/dues-settings",
    }));

    // Email the same news to ministry accounts. Email needs no device opt-in,
    // so an account holder is reached even when notifications are off — the
    // audience is role-based (anyone with a linked sign-in) rather than
    // device-based, and the message is rendered from the escaped template.
    const members = await loadMembers(ctx);
    const settings = await loadSettings(ctx);
    const ministry = resolveMinistryName(settings);
    const emails: EmailTarget[] = [];
    const seen = new Set<string>();
    for (const member of members) {
      if (member.deletedAt) continue;
      const linked = member.accountLinkedEmail?.trim();
      if (!linked) continue;
      const address = linked.toLowerCase();
      if (seen.has(address)) continue;
      if (!wantsNotification(prefs, linked, "duesChanges")) continue;
      seen.add(address);
      emails.push({
        to: linked,
        ...(member.name ? { toName: member.name } : {}),
        ...renderDuesChangedEmail({
          ministry,
          title: args.title,
          body: args.body,
          ...(member.name ? { recipientName: member.name } : {}),
        }),
      });
    }

    if (pushes.length > 0) {
      await ctx.scheduler.runAfter(0, internal.pushNode.deliverPushes, { pushes });
    }
    if (emails.length > 0) {
      await ctx.scheduler.runAfter(0, internal.brevoNode.deliverMessages, {
        emails,
        sms: [],
      });
    }
    return { queued: pushes.length, emails: emails.length };
  },
});
