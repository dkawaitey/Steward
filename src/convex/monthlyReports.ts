/**
 * Scheduled monthly financial report.
 *
 * On the first morning of each month (`crons.ts`) this mutation mails the
 * ministry's Finance Head, Treasurer and Administrator a branded summary of
 * the month that just ended, with the month's transactions attached as CSV.
 *
 * Deliberate choices:
 *   - The report is computed here from the records. A client could not be
 *     trusted with the arithmetic even if it were open, and this way the email
 *     can be sent while nobody has the app running at all.
 *   - Figures come from the same helpers the app uses (`reportCore.ts`, which
 *     shares `computeOwing` with the reminder pipeline), so the report and the
 *     reminders can never disagree about who still owes.
 *   - One run per month: if the deployment replays the job, no one receives the
 *     report twice.
 *   - A month with nothing recorded is skipped rather than mailed as an empty
 *     form — the run is still recorded so Settings shows the schedule is live.
 *
 * SECURITY: `internalMutation` — not callable from a client, so no signed-in
 * caller can trigger ministry-wide email.
 */

import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  AUTOMATION_COLLECTION,
  deliverableEmail,
  duesAmountForPeriod,
  loadDuesPayments,
  loadMembers,
  loadSettings,
  resolveMinistryName,
} from "./duesCore";
import { normalizePosition } from "./authz";
import {
  MONTHLY_AUTOMATION_ID,
  REPORT_RECIPIENT_POSITIONS,
  buildMonthlyFigures,
  buildMonthlyReportCsv,
  previousPeriod,
  type MonthSubmission,
  type MonthTransaction,
  type MonthlyReportRun,
} from "./reportCore";
import { renderMonthlyReportEmail } from "./emailTemplates";
import { notificationPrefsIndex, wantsNotification } from "./notificationCore";

interface EmailTarget {
  to: string;
  toName?: string;
  subject: string;
  text: string;
  html: string;
  attachments?: { name: string; text: string }[];
}

async function loadTransactions(ctx: any): Promise<MonthTransaction[]> {
  const rows = await ctx.db
    .query("records")
    .withIndex("by_collection", (q: any) => q.eq("collection", "transactions"))
    .collect();
  return rows.map((row: { value: unknown }) => (row.value ?? {}) as MonthTransaction);
}

async function loadSubmissions(ctx: any): Promise<MonthSubmission[]> {
  const rows = await ctx.db
    .query("records")
    .withIndex("by_collection", (q: any) => q.eq("collection", "submissions"))
    .collect();
  return rows.map((row: { value: unknown }) => (row.value ?? {}) as MonthSubmission);
}

/** Turn the ministry name and period into a safe attachment filename. */
export function reportAttachmentName(
  ministry: string,
  period: string,
): string {
  const slug =
    ministry
      .trim()
      .replace(/[^\w]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "Ministry";
  return `${slug}-${period}-transactions.csv`;
}

export const runMonthlyReportEmail = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const period = previousPeriod(now);

    const existing = await ctx.db
      .query("records")
      .withIndex("by_collection_id", (q) =>
        q.eq("collection", AUTOMATION_COLLECTION).eq("id", MONTHLY_AUTOMATION_ID),
      )
      .first();
    const previous = (existing?.value as MonthlyReportRun | undefined) ?? null;
    if (previous && previous.period === period) {
      return { ...previous, skipped: true, reason: "already sent for this month" };
    }

    const [settings, members, payments, transactions, submissions] =
      await Promise.all([
        loadSettings(ctx),
        loadMembers(ctx),
        loadDuesPayments(ctx),
        loadTransactions(ctx),
        loadSubmissions(ctx),
      ]);

    const dueAmount = duesAmountForPeriod(settings, period);
    const ministry = resolveMinistryName(settings);
    const figures = buildMonthlyFigures({
      period,
      transactions,
      members,
      payments,
      submissions,
      dueAmount,
    });

    // Recipients are the roles that own the money: a member record with an
    // email (the linked login address first, then the member's own address).
    // Anyone who switched the monthly report off is left out — the setting is
    // theirs, and the figures stay in the app for them either way.
    const prefs = notificationPrefsIndex(
      await ctx.db.query("notificationPrefs").collect(),
    );
    const seen = new Set<string>();
    const recipients: { name: string; email: string }[] = [];
    for (const member of members) {
      if (member.deletedAt) continue;
      const position = normalizePosition(member.leadershipPosition);
      if (!position || !REPORT_RECIPIENT_POSITIONS.has(position)) {
        continue;
      }
      const deliverable =
        deliverableEmail(member.accountLinkedEmail) ?? deliverableEmail(member.email);
      const email = (deliverable ?? "").toLowerCase();
      if (!email || seen.has(email)) continue;
      if (!wantsNotification(prefs, email, "reports")) continue;
      seen.add(email);
      recipients.push({ name: (member.name ?? "").trim(), email });
    }

    let skipReason: string | null = null;
    if (!figures.hasActivity) {
      skipReason = "no financial activity was recorded for the month";
    } else if (recipients.length === 0) {
      skipReason =
        "no Finance Head, Treasurer or Administrator is set to receive the monthly report";
    }

    const run: MonthlyReportRun = {
      id: MONTHLY_AUTOMATION_ID,
      period,
      ranAt: now,
      emails: 0,
      recipients: recipients.length,
      income: figures.income,
      expenses: figures.expenses,
      net: figures.net,
      duesCollected: figures.dues.collected,
      outstanding: figures.dues.outstanding,
      skipped: skipReason,
    };

    if (!skipReason) {
      const attachmentName = reportAttachmentName(ministry, period);
      const csv = buildMonthlyReportCsv(transactions, period);
      const emails: EmailTarget[] = recipients.map((recipient) => ({
        to: recipient.email,
        ...(recipient.name ? { toName: recipient.name } : {}),
        ...renderMonthlyReportEmail({
          ministry,
          figures,
          attachmentName,
          ...(recipient.name ? { recipientName: recipient.name } : {}),
        }),
        attachments: [{ name: attachmentName, text: csv }],
      }));

      await ctx.scheduler.runAfter(0, internal.brevoNode.deliverMessages, {
        emails,
        sms: [],
        source: `Monthly report — ${period}`,
        actorName: "Steward (scheduled)",
      });
      run.emails = emails.length;
    }

    if (existing) {
      await ctx.db.patch(existing._id, { value: run });
    } else {
      await ctx.db.insert("records", {
        collection: AUTOMATION_COLLECTION,
        id: MONTHLY_AUTOMATION_ID,
        value: run,
      });
    }

    // Only an actual send is audited, so a quiet month doesn't add noise to the
    // trail an Auditor reads.
    if (run.emails > 0) {
      const auditId = `audit-monthly-report-${now}`;
      await ctx.db.insert("records", {
        collection: "audit",
        id: auditId,
        value: {
          id: auditId,
          action: "MONTHLY REPORT EMAILED",
          module: "reports",
          actorName: "Steward (scheduled)",
          actorEmail: null,
          memberId: null,
          recordId: null,
          timestamp: now,
          previous: null,
          next: null,
          reason: `${figures.label} report sent to ${run.emails} recipient(s); income ${figures.income / 100}, expenses ${figures.expenses / 100}, net ${figures.net / 100}, outstanding dues ${figures.dues.outstanding / 100}.`,
        },
      });
    }

    return { ...run, skipped: false };
  },
});
