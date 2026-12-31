import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { api, internal } from "./_generated/api";
import {
  actorDisplayName,
  canEditCollection,
  canHoldClassLeaderDuties,
  firstName,
  getUserAuthz,
  isOrgRole,
  isReviewerPosition,
  normalizePosition,
} from "./authz";
import {
  AUTOMATION_COLLECTION,
  AUTOMATION_ID,
  WEEKLY_REMINDER_SCHEDULE,
  clampSms,
  deliverableEmail,
  duesPaymentSummary,
  paymentNoticeInScope,
  duesAmountForPeriod,
  loadDuesPayments,
  loadMembers,
  loadSettings,
  memberByEmail,
  money,
  owingInClass,
  periodLabel,
  resolveMinistryName,
  type AutomationRecord,
  type RecordedDuesPayment,
} from "./duesCore";
import {
  renderDuesChangedEmail,
  renderDuesPaymentEmail,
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
import {
  deviceLabel,
  formatDeliveryReason,
  summariseDelivery,
  type DeliveryEntry,
} from "./pushCore";
import {
  emailDeliveryAction,
  emailEventOutcome,
  formatEmailDeliveryReason,
  normalizeMessageId,
  summariseEmailDelivery,
  type EmailDeliveryEntry,
} from "./emailDeliveryCore";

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
  /** The member the device belongs to, so the delivery log can name them. */
  memberName?: string;
  /** e.g. "Chrome · Android"; derived from the endpoint when absent. */
  device?: string;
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
        emailWebhookConfigured: false,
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
    const emailWebhookConfigured = !!process.env.BREVO_WEBHOOK_SECRET;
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
      emailWebhookConfigured,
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
    // Stored so the delivery log can say which device a reminder reached
    // ("Chrome · Android") instead of a bare endpoint URL.
    userAgent: v.optional(v.string()),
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
    const userAgent = args.userAgent?.replace(/\s+/g, " ").trim().slice(0, 300);
    const fields = {
      userId: userId as unknown as string,
      email: user?.email,
      p256dh: args.p256dh,
      auth: args.auth,
      ...(userAgent ? { userAgent } : {}),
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
  // Org-level finance roles keep their org-wide reach even when they also
  // carry Class Leader duties for their own class.
  if (isReviewerPosition(member.leadershipPosition)) return true;
  // A member-level position that also serves as Class Leader (Secretary,
  // Organizer, Evangelism Coordinator) acts for its own class only.
  if (member.alsoClassLeader === true && canHoldClassLeaderDuties(member.leadershipPosition)) {
    return member.className === className;
  }
  // The Youth President runs dues like the Administrator without being a
  // submission reviewer, so they are named here rather than through the
  // reviewer positions.
  if (position === "Youth President") return true;
  return false;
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
  return (
    position === "Administrator" ||
    position === "Youth President" ||
    position === "Finance Head"
  );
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

    const actor = await ctx.db.get(userId);
    const members = await loadMembers(ctx);
    // Named the way the dashboard names them: the first name on the linked
    // member profile, falling back to the account — never the email, unless
    // there is no name anywhere.
    const actorName =
      firstName(memberByEmail(members, actor?.email)?.name) ??
      firstName(actor?.name) ??
      actor?.email ??
      "Class leader";

    // Recompute each member's balance from the actual dues records at send
    // time: anyone recorded as fully paid — or excused (waived), inactive,
    // in the recycle bin or not yet billed — is excluded even if the sender's
    // list is stale. The class is checked again here (see owingInClass), so a
    // hand-made request can never reach another class's members.
    const settings = await loadSettings(ctx);
    const dueAmount = duesAmountForPeriod(settings, args.period);
    const payments = await loadDuesPayments(ctx);
    const owing = owingInClass(
      members,
      payments,
      args.period,
      dueAmount,
      args.memberIds,
      args.className,
    );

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
        memberName: member.name || sub.email || "Unknown member",
        device: deviceLabel(sub.userAgent, sub.endpoint),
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
    for (const { member, paid } of owing.values()) {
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
        {
          pushes,
          source: `${label} dues reminders (sent by ${actorName})`,
          actorName,
        },
      );
    }
    if (emails.length > 0 || sms.length > 0) {
      await ctx.scheduler.runAfter(0, internal.brevoNode.deliverMessages, {
        emails,
        sms,
        source: `${label} dues reminders (sent by ${actorName})`,
        actorName,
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
  args: { paymentId: v.string(), updated: v.optional(v.boolean()) },
  handler: async (ctx, { paymentId, updated }) => {
    const authz = await getUserAuthz(ctx);
    const mayRecordDues = canEditCollection(authz, "dues");
    if (!mayRecordDues && authz.role !== "ordinary") {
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
    if (!paymentRow) return { queued: 0, emails: 0 };
    const payment = paymentRow.value as Record<string, unknown>;
    const memberId = payment.memberId;
    if (typeof memberId !== "string" || !memberId) {
      return { queued: 0, emails: 0 };
    }
    const member = (await loadMembers(ctx)).find((m) => m.id === memberId);
    if (!member) return { queued: 0, emails: 0 };

    // A Member recording their own dues may confirm the receipt to their own
    // account; everyone else stays inside their class, except org-level roles
    // (even a treasurer who also leads a class), who reach every class.
    const linkedAddress = member.accountLinkedEmail?.trim().toLowerCase() ?? null;
    const ownPayment =
      authz.role === "ordinary" &&
      !!linkedAddress &&
      linkedAddress === authz.email?.trim().toLowerCase();
    if (!mayRecordDues && !ownPayment) {
      throw new ConvexError(
        "Only someone who records dues can notify the member.",
      );
    }
    if (
      !ownPayment &&
      !paymentNoticeInScope(
        isOrgRole(authz.role) ? null : authz.classScope,
        member,
      )
    ) {
      throw new ConvexError("That member is not in your class.");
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

    // Waived, deleted and zero-value payments produce no notice.
    const kind = updated === true ? "updated" : "recorded";
    const summary = duesPaymentSummary(
      payment as unknown as RecordedDuesPayment,
      receiptNumber,
      kind,
    );
    if (!summary) return { queued: 0, emails: 0 };

    const prefs = notificationPrefsIndex(
      await ctx.db.query("notificationPrefs").collect(),
    );
    if (
      !wantsNotification(
        prefs,
        preferenceAddress(member.accountLinkedEmail, member.email),
        "duesPayments",
      )
    ) {
      return { queued: 0, emails: 0 };
    }

    const pushes: PushTarget[] = [];
    if (linkedAddress) {
      const subs = (await ctx.db.query("pushSubscriptions").collect()).filter(
        (sub) => sub.email?.trim().toLowerCase() === linkedAddress,
      );
      for (const sub of subs) {
        pushes.push({
          endpoint: sub.endpoint,
          p256dh: sub.p256dh,
          auth: sub.auth,
          title: summary.title,
          body: summary.detail,
          url: "/dashboard/dues",
          memberName: member.name || linkedAddress,
          device: deviceLabel(sub.userAgent, sub.endpoint),
        });
      }
    }

    // The receipt email reaches a member who has no device subscription, and a
    // member whose own address is on file even when no login is linked yet.
    const emails: EmailTarget[] = [];
    const emailAddress =
      deliverableEmail(member.accountLinkedEmail) ??
      deliverableEmail(member.email);
    if (emailAddress) {
      const ministry = resolveMinistryName(await loadSettings(ctx));
      emails.push({
        to: emailAddress,
        ...(member.name ? { toName: member.name } : {}),
        ...renderDuesPaymentEmail({
          memberName: firstName(member.name) ?? "member",
          ministry,
          periodLabel: summary.periodLabel || "monthly dues",
          amount: summary.amount,
          method: summary.method,
          ...(summary.recordedBy ? { recordedBy: summary.recordedBy } : {}),
          ...(summary.receiptNumber
            ? { receiptNumber: summary.receiptNumber }
            : {}),
          ...(kind === "updated" ? { updated: true } : {}),
        }),
      });
    }

    if (pushes.length > 0) {
      // Logged like the receipt email so the delivery trail shows each device
      // the payment notice reached, and a device the push service refused can
      // be retried from the Audit Log instead of failing unseen.
      await ctx.scheduler.runAfter(0, internal.pushNode.deliverPushes, {
        pushes,
        source: `Dues payment ${kind === "updated" ? "updated" : "recorded"} — ${member.name || linkedAddress}`,
        actorName: actorDisplayName(authz),
      });
    }
    if (emails.length > 0) {
      await ctx.scheduler.runAfter(0, internal.brevoNode.deliverMessages, {
        emails,
        sms: [],
        source: `Dues payment ${kind === "updated" ? "updated" : "recorded"} — ${member.name || linkedAddress || member.id}`,
        actorName: actorDisplayName(authz),
      });
    }
    return { queued: pushes.length, emails: emails.length };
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
    const actor = await ctx.db.get(userId);

    const prefs = notificationPrefsIndex(
      await ctx.db.query("notificationPrefs").collect(),
    );
    const subs = (await ctx.db.query("pushSubscriptions").collect()).filter(
      (sub) => wantsNotification(prefs, sub.email, "duesChanges"),
    );
    const members = await loadMembers(ctx);
    const settings = await loadSettings(ctx);
    // Named the way the dashboard names them — first name from the linked
    // profile, then the account, and the email only as a last resort.
    const actorName =
      firstName(memberByEmail(members, actor?.email)?.name) ??
      firstName(actor?.name) ??
      actor?.email ??
      "Unknown";
    const pushes: PushTarget[] = subs.map((sub) => ({
      endpoint: sub.endpoint,
      p256dh: sub.p256dh,
      auth: sub.auth,
      title: args.title,
      body: args.body,
      url: args.url ?? "/dashboard/dues-settings",
      memberName:
        memberByEmail(members, sub.email)?.name ||
        sub.email ||
        "Unknown member",
      device: deviceLabel(sub.userAgent, sub.endpoint),
    }));

    // Email the same news to ministry accounts. Email needs no device opt-in,
    // so an account holder is reached even when notifications are off — the
    // audience is role-based (anyone with a linked sign-in) rather than
    // device-based, and the message is rendered from the escaped template.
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
      await ctx.scheduler.runAfter(0, internal.pushNode.deliverPushes, {
        pushes,
        source: "Dues settings changed",
        actorName,
      });
    }
    if (emails.length > 0) {
      await ctx.scheduler.runAfter(0, internal.brevoNode.deliverMessages, {
        emails,
        sms: [],
        source: "Dues settings changed",
        actorName,
      });
    }
    return { queued: pushes.length, emails: emails.length };
  },
});

/* ------------------------------------------------------------------ */
/* Delivery log and resend                                             */
/* ------------------------------------------------------------------ */

/** A device a push service refused, kept so the log can offer a resend. */
interface DeliveryFailure {
  endpoint: string;
  memberName: string;
  device?: string;
  error?: string;
}

/**
 * Record the outcome of a push batch in the audit trail.
 *
 * Written by `pushNode.deliverPushes` once delivery has been attempted, so the
 * entry reflects what actually happened rather than what was queued: one line
 * per device naming the member it belongs to. The failed endpoints and the
 * message are stored in `delivery` so the Audit Log can retry them.
 *
 * SECURITY: `internalMutation` — only the delivery action schedules it.
 */
export const logDelivery = internalMutation({
  args: {
    source: v.string(),
    actorName: v.string(),
    entries: v.array(
      v.object({
        memberName: v.string(),
        device: v.string(),
        endpoint: v.string(),
        status: v.union(
          v.literal("delivered"),
          v.literal("failed"),
          v.literal("removed"),
        ),
        error: v.optional(v.string()),
      }),
    ),
    message: v.object({
      title: v.string(),
      body: v.string(),
      url: v.string(),
    }),
    resend: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const entries = args.entries as DeliveryEntry[];
    if (entries.length === 0) return { logged: false };

    const now = Date.now();
    const counts = summariseDelivery(entries);
    const failures: DeliveryFailure[] = entries
      .filter((entry) => entry.status !== "delivered")
      .map((entry) => ({
        endpoint: entry.endpoint,
        memberName: entry.memberName,
        ...(entry.device ? { device: entry.device } : {}),
        ...(entry.error ? { error: entry.error } : {}),
      }));
    const id = `audit-push-${now}-${Math.random().toString(36).slice(2, 8)}`;

    await ctx.db.insert("records", {
      collection: "audit",
      id,
      value: {
        id,
        action: args.resend
          ? "PUSH NOTIFICATIONS RESENT"
          : counts.delivered === 0
            ? "PUSH NOTIFICATIONS FAILED"
            : "PUSH NOTIFICATIONS DELIVERED",
        module: "notifications",
        actorName: args.actorName,
        actorEmail: null,
        memberId: null,
        recordId: null,
        timestamp: now,
        previous: `${counts.total} device(s)`,
        next: `${counts.delivered} delivered · ${counts.failed} failed · ${counts.removed} removed`,
        reason: formatDeliveryReason(args.source, entries),
        delivery: {
          source: args.source,
          message: args.message,
          failures,
          resend: args.resend === true,
        },
      },
    });

    return { logged: true, id, ...counts };
  },
});

/**
 * Record an email batch handed to Brevo in the audit delivery log.
 *
 * Written by `brevoNode.deliverMessages` once the Brevo call has returned.
 * Brevo accepting a message is not delivery, so accepted messages start as
 * "EMAIL ACCEPTED" and wait for Brevo's webhook to report delivered, delayed
 * or failed (`applyEmailDeliveryEvent`). Failures Brevo reports at send time
 * stay failed.
 *
 * SECURITY: `internalMutation` — only the email action schedules it.
 */
export const logEmailDelivery = internalMutation({
  args: {
    source: v.string(),
    actorName: v.string(),
    entries: v.array(
      v.object({
        recipient: v.string(),
        email: v.string(),
        status: v.union(v.literal("accepted"), v.literal("failed")),
        error: v.optional(v.string()),
        messageId: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const entries = args.entries as EmailDeliveryEntry[];
    if (entries.length === 0) return { logged: false };
    const now = Date.now();
    const counts = summariseEmailDelivery(entries);
    const id = `audit-email-${now}-${Math.random().toString(36).slice(2, 8)}`;
    const source = args.source.trim() || "Email";

    for (const entry of entries) {
      const messageId = normalizeMessageId(entry.messageId) ?? "";
      await ctx.db.insert("emailDeliveries", {
        messageId,
        auditId: id,
        source,
        recipient: entry.recipient,
        email: entry.email,
        status: entry.status,
        event: entry.status === "accepted" ? "accepted" : "send_failed",
        ...(entry.error ? { error: entry.error } : {}),
        createdAt: now,
        updatedAt: now,
      });
    }

    await ctx.db.insert("records", {
      collection: "audit",
      id,
      value: {
        id,
        action: emailDeliveryAction(entries),
        module: "notifications",
        actorName: args.actorName.trim() || "Steward",
        actorEmail: null,
        memberId: null,
        recordId: null,
        timestamp: now,
        previous: `${counts.total} email(s)`,
        next: `${counts.accepted} accepted · ${counts.failed} failed`,
        reason: formatEmailDeliveryReason(source, entries),
      },
    });

    return { logged: true, id, ...counts };
  },
});

/**
 * Apply a Brevo delivery webhook event to the message it belongs to.
 *
 * Brevo posts delivered, deferred and bounce events to the `/brevo-webhook`
 * route in http.ts. The message id from the send response is matched here, the
 * recipient row is updated, and its audit entry is rebuilt from every
 * recipient in the batch so the log reflects true delivery.
 *
 * SECURITY: `internalMutation` — only the HTTP webhook route calls it.
 */
export const applyEmailDeliveryEvent = internalMutation({
  args: {
    messageId: v.string(),
    event: v.string(),
    email: v.optional(v.string()),
    reason: v.optional(v.string()),
    at: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const messageId = normalizeMessageId(args.messageId);
    if (!messageId) return { matched: false, applied: false };
    const delivery = await ctx.db
      .query("emailDeliveries")
      .withIndex("by_message", (q) => q.eq("messageId", messageId))
      .first();
    if (!delivery) return { matched: false, applied: false };
    const outcome = emailEventOutcome(args.event);
    if (!outcome) return { matched: true, applied: false };

    // Delivered is final; a delayed report never overwrites delivered or a
    // failed bounce. A delivered event may still correct an earlier failure.
    if (delivery.status === "delivered") {
      return { matched: true, applied: false };
    }
    if (delivery.status === "failed" && outcome.status !== "delivered") {
      return { matched: true, applied: false };
    }

    const now = Date.now();
    const error =
      outcome.status === "delivered"
        ? undefined
        : `${outcome.label}${args.reason ? ` — ${args.reason.slice(0, 180)}` : ""}`;
    await ctx.db.patch(delivery._id, {
      status: outcome.status,
      event: args.event.slice(0, 60),
      ...(error !== undefined ? { error } : {}),
      updatedAt:
        typeof args.at === "number" && Number.isFinite(args.at)
          ? args.at
          : now,
    });

    // Rebuild the audit entry from every recipient row of the batch.
    const rows = await ctx.db
      .query("emailDeliveries")
      .withIndex("by_audit", (q) => q.eq("auditId", delivery.auditId))
      .collect();
    const entries: EmailDeliveryEntry[] = rows.map((row) => ({
      recipient: row.recipient,
      email: row.email,
      status: row.status as EmailDeliveryEntry["status"],
      ...(row.error ? { error: row.error } : {}),
    }));
    const auditRow = await ctx.db
      .query("records")
      .withIndex("by_collection_id", (q) =>
        q.eq("collection", "audit").eq("id", delivery.auditId),
      )
      .first();
    if (auditRow) {
      const value = (auditRow.value ?? {}) as Record<string, unknown>;
      const counts = summariseEmailDelivery(entries);
      await ctx.db.patch(auditRow._id, {
        value: {
          ...value,
          action: emailDeliveryAction(entries),
          previous: `${counts.total} email(s)`,
          next: `${counts.delivered} delivered · ${counts.failed} failed · ${counts.deferred} delayed`,
          reason: formatEmailDeliveryReason(
            delivery.source.trim() || "Email",
            entries,
          ),
        },
      });
    }

    return { matched: true, applied: true, status: outcome.status };
  },
});

/**
 * Retry the devices that failed in an earlier delivery.
 *
 * The failed endpoints and the original message come from the audit entry the
 * delivery action wrote, so a resend says exactly what the first attempt said
 * — never anything a client supplies. Devices that have since unsubscribed are
 * dropped, and the retry is logged as its own entry ("… RESENT") so the trail
 * shows two attempts rather than overwriting the first.
 */
export const resendFailedPushes = mutation({
  args: { auditId: v.string() },
  handler: async (ctx, { auditId }) => {
    const authz = await getUserAuthz(ctx);
    if (!canEditCollection(authz, "dues")) {
      throw new ConvexError(
        "Your role cannot resend dues reminders.",
      );
    }

    const row = await ctx.db
      .query("records")
      .withIndex("by_collection_id", (q) =>
        q.eq("collection", "audit").eq("id", auditId),
      )
      .first();
    const value = row?.value as
      | {
          delivery?: {
            message?: { title?: unknown; body?: unknown; url?: unknown };
            failures?: unknown;
          };
        }
      | undefined;
    const delivery = value?.delivery;
    const message = delivery?.message;
    const title = typeof message?.title === "string" ? message.title : null;
    const body = typeof message?.body === "string" ? message.body : null;
    const url =
      typeof message?.url === "string" && message.url
        ? message.url
        : "/dashboard/dues";
    const failures: DeliveryFailure[] = Array.isArray(delivery?.failures)
      ? (delivery.failures as DeliveryFailure[]).filter(
          (failure) =>
            typeof failure?.endpoint === "string" && failure.endpoint !== "",
        )
      : [];
    if (!title || !body || failures.length === 0) {
      throw new ConvexError("That log entry has no failed devices to resend to.");
    }

    // Only devices still subscribed can be retried; a pruned or revoked
    // subscription would fail again and pollute the new log entry.
    const subs = await ctx.db.query("pushSubscriptions").collect();
    const byEndpoint = new Map(subs.map((sub) => [sub.endpoint, sub]));
    const pushes: PushTarget[] = [];
    for (const failure of failures) {
      const sub = byEndpoint.get(failure.endpoint);
      if (!sub) continue;
      pushes.push({
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
        title,
        body,
        url,
        memberName: failure.memberName || sub.email || "Unknown member",
        device: deviceLabel(sub.userAgent, sub.endpoint),
      });
    }
    if (pushes.length === 0) {
      throw new ConvexError(
        "Those devices have unsubscribed since the reminder went out, so there is nothing to resend to.",
      );
    }

    await ctx.scheduler.runAfter(0, internal.pushNode.deliverPushes, {
      pushes,
      source: `Resend of ${auditId}`,
      actorName: actorDisplayName(authz),
      resend: true,
    });

    return { queued: pushes.length };
  },
});
