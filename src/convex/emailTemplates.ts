/**
 * Branded email templates for Steward.
 *
 * Brevo accepts both a plain-text and an HTML body; every email Steward sends
 * carries the HTML version so members and staff get a real message rather than
 * a wall of unstyled words. The plain-text part is still sent, because some
 * clients (and screen readers) prefer it.
 *
 * All templates share one `renderEmailLayout` shell — same header gradient,
 * card, figures table and footer — so a dues reminder, a dues-rate change and
 * a submission notice are recognisably the same product.
 *
 * These functions are pure and side-effect free, so a manual send and the
 * scheduled run render byte-identical messages from the same figures.
 *
 * SECURITY: every value that can come from a member, from Settings, or from
 * a client-supplied notification title/body is HTML escaped before it is
 * interpolated. Nobody can inject markup into the ministry's email.
 */

import { money } from "./duesCore";
import type { MonthlyFigures } from "./reportCore";

/** Colours mirror the app theme (src/index.css). */
const PRIMARY = "#66BB6A";
const PRIMARY_DARK = "#2E7D32";
const ACCENT = "#10B981";
const TEXT = "#1F2937";
const MUTED = "#6B7280";
const BORDER = "#E5E7EB";
const SURFACE = "#F4F6F5";
const DANGER = "#DC2626";

/** Escape text for safe interpolation into an HTML document. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Escape, then turn newlines into line breaks. */
function escapeMultiline(value: string): string {
  return escapeHtml(value).replace(/\r?\n/g, "<br />");
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

/** Header colour treatment, chosen by how good the news is. */
type Accent = "primary" | "warning" | "danger";

const GRADIENTS: Record<Accent, string> = {
  primary: `linear-gradient(135deg,${PRIMARY} 0%,${ACCENT} 100%)`,
  warning: `linear-gradient(135deg,#F59E0B 0%,#D97706 100%)`,
  danger: `linear-gradient(135deg,#EF4444 0%,${DANGER} 100%)`,
};

interface LayoutInput {
  ministry: string;
  /** Small uppercase label in the header, e.g. "Dues Reminder". */
  tag: string;
  heading: string;
  accent?: Accent;
  /** Hidden preview line shown by many inboxes. */
  preheader?: string;
  /** Already-escaped body markup. */
  bodyHtml: string;
  footerNote: string;
  subject: string;
}

/**
 * The shared shell: gradient header, white rounded card, muted footer.
 * Table-based with inline styles — the only markup email clients (including
 * Outlook) render reliably.
 */
function renderEmailLayout(input: LayoutInput): string {
  const { ministry, tag, heading, subject } = input;
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background:${SURFACE};">
    ${
      input.preheader
        ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(input.preheader)}</div>`
        : ""
    }
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SURFACE};padding:28px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#FFFFFF;border:1px solid ${BORDER};border-radius:16px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
            <tr>
              <td style="background:${GRADIENTS[input.accent ?? "primary"]};padding:26px 28px;">
                <p style="margin:0;font-size:13px;letter-spacing:0.12em;text-transform:uppercase;color:#EEF7EF;font-weight:600;">${escapeHtml(ministry)}</p>
                <h1 style="margin:6px 0 0;font-size:22px;line-height:1.3;color:#FFFFFF;font-weight:700;">${escapeHtml(tag)}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                ${input.bodyHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:18px 28px;background:${SURFACE};border-top:1px solid ${BORDER};">
                <p style="margin:0;font-size:12px;line-height:1.6;color:${MUTED};">
                  ${escapeHtml(input.footerNote)}
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

/** One row of a figures table. */
function figureRow(
  label: string,
  value: string,
  options: { emphasis?: boolean; last?: boolean } = {},
): string {
  const border = options.last ? "" : `border-bottom:1px solid ${BORDER};`;
  const weight = options.emphasis ? "700" : "500";
  const colour = options.emphasis ? PRIMARY_DARK : TEXT;
  const size = options.emphasis ? "17px" : "15px";
  return `
                  <tr>
                    <td style="padding:12px 0;${border}font-size:15px;color:${MUTED};font-weight:500;">${label}</td>
                    <td align="right" style="padding:12px 0;${border}font-size:${size};color:${colour};font-weight:${weight};">${value}</td>
                  </tr>`;
}

/** A rounded surface holding label/value rows. */
function figuresTable(rows: { label: string; value: string; emphasis?: boolean }[]): string {
  const body = rows
    .map((row, index) =>
      figureRow(row.label, row.value, {
        ...(row.emphasis ? { emphasis: true } : {}),
        last: index === rows.length - 1,
      }),
    )
    .join("");
  return `
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SURFACE};border:1px solid ${BORDER};border-radius:12px;padding:4px 18px;">${body}
                </table>`;
}

/**
 * A compact multi-column table, for figures that need their own columns
 * (per-class dues, submissions). Numeric columns are right-aligned.
 */
function dataTable(
  headers: string[],
  rows: string[][],
  align: ("left" | "right")[] = [],
): string {
  const head = headers
    .map(
      (header, index) =>
        `<th align="${align[index] ?? "left"}" style="padding:8px 10px;font-size:11px;letter-spacing:0.06em;text-transform:uppercase;color:${MUTED};font-weight:600;border-bottom:1px solid ${BORDER};">${escapeHtml(header)}</th>`,
    )
    .join("");
  const body = rows
    .map(
      (row) =>
        `<tr>${row
          .map(
            (cell, index) =>
              `<td align="${align[index] ?? "left"}" style="padding:9px 10px;font-size:14px;color:${TEXT};border-bottom:1px solid ${BORDER};">${cell}</td>`,
          )
          .join("")}</tr>`,
    )
    .join("");
  return `
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:16px;border:1px solid ${BORDER};border-radius:12px;background:#FFFFFF;">
                  <tr>${head}</tr>${body}
                </table>`;
}

/** A tinted callout panel with an uppercase title. */
function panel(options: {
  title: string;
  /** Already-escaped body markup. */
  bodyHtml: string;
  tint: string;
  barColour: string;
  titleColour: string;
}): string {
  return `
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px;background:${options.tint};border-left:4px solid ${options.barColour};border-radius:8px;">
                  <tr>
                    <td style="padding:16px 18px;font-size:14px;line-height:1.6;color:${TEXT};">
                      <strong style="display:block;margin-bottom:6px;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:${options.titleColour};">${escapeHtml(options.title)}</strong>
                      ${options.bodyHtml}
                    </td>
                  </tr>
                </table>`;
}

/* ------------------------------------------------------------------ */
/* Dues reminder                                                       */
/* ------------------------------------------------------------------ */

export interface DuesReminderEmailInput {
  memberName: string;
  ministry: string;
  /** Human-readable period, e.g. "March 2026". */
  periodLabel: string;
  /** Pesewas. */
  dueAmount: number;
  /** Pesewas. */
  paid: number;
  /** Pesewas. */
  outstanding: number;
  instructions?: string;
}

export function renderDuesReminderEmail(
  input: DuesReminderEmailInput,
): RenderedEmail {
  const { memberName, ministry, periodLabel, dueAmount, paid, outstanding } =
    input;
  const instructions = input.instructions?.trim() ?? "";
  const subject = `${ministry} — dues reminder for ${periodLabel}`;

  const text = [
    `Dear ${memberName},`,
    "",
    `This is a friendly reminder that your ${ministry} monthly dues for ${periodLabel} are outstanding.`,
    "",
    `  Expected dues: ${money(dueAmount)}`,
    `  Amount paid:   ${money(paid)}`,
    `  Outstanding:   ${money(outstanding)}`,
    ...(instructions ? ["", instructions] : []),
    "",
    "Thank you for your faithful giving.",
  ].join("\n");

  const bodyHtml = `
                <p style="margin:0 0 16px;font-size:16px;color:${TEXT};">Dear ${escapeHtml(memberName)},</p>
                <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:${MUTED};">
                  This is a friendly reminder that your dues for
                  <strong style="color:${TEXT};font-weight:600;">${escapeHtml(periodLabel)}</strong>
                  are still outstanding. Here is what the ministry records show:
                </p>
                ${figuresTable([
                  { label: "Expected dues", value: escapeHtml(money(dueAmount)) },
                  { label: "Amount paid", value: escapeHtml(money(paid)) },
                  {
                    label: "Outstanding balance",
                    value: escapeHtml(money(outstanding)),
                    emphasis: true,
                  },
                ])}
                ${
                  instructions
                    ? panel({
                        title: "How to pay",
                        bodyHtml: escapeMultiline(instructions),
                        tint: "#F1F9F2",
                        barColour: PRIMARY,
                        titleColour: PRIMARY_DARK,
                      })
                    : ""
                }
                <p style="margin:22px 0 0;font-size:15px;line-height:1.6;color:${MUTED};">
                  Thank you for your faithful giving.
                </p>`;

  return {
    subject,
    text,
    html: renderEmailLayout({
      ministry,
      tag: "Monthly Dues Reminder",
      heading: "Monthly Dues Reminder",
      preheader: `${money(outstanding)} outstanding for ${periodLabel}.`,
      subject,
      bodyHtml,
      footerNote: `Sent by Steward on behalf of ${ministry}. If you have already paid, please speak with your Class Leader so the record can be updated.`,
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Dues payment received                                               */
/* ------------------------------------------------------------------ */

export interface DuesPaymentEmailInput {
  /** First name used in the greeting. */
  memberName: string;
  ministry: string;
  /** Human-readable period, e.g. "March 2026". */
  periodLabel: string;
  /** Pesewas. */
  amount: number;
  method: string;
  /** First name of the person who recorded the payment. */
  recordedBy?: string;
  receiptNumber?: string;
  /** True when an existing payment was corrected instead of recorded. */
  updated?: boolean;
}

export function renderDuesPaymentEmail(
  input: DuesPaymentEmailInput,
): RenderedEmail {
  const { memberName, ministry, periodLabel, amount, method } = input;
  const recordedBy = input.recordedBy?.trim() ?? "";
  const receiptNumber = input.receiptNumber?.trim() ?? "";
  const updated = input.updated === true;
  const subject = updated
    ? `${ministry} — dues updated for ${periodLabel}`
    : `${ministry} — dues received for ${periodLabel}`;

  const text = [
    `Dear ${memberName},`,
    "",
    updated
      ? `Your ${ministry} monthly dues for ${periodLabel} have been updated. Here is what the ministry records show:`
      : `Your ${ministry} monthly dues for ${periodLabel} have been recorded.`,
    "",
    `  Amount received: ${money(amount)}`,
    `  Payment method:  ${method}`,
    ...(recordedBy ? [`  Recorded by:     ${recordedBy}`] : []),
    ...(receiptNumber ? [`  Receipt number:  ${receiptNumber}`] : []),
    "",
    "Thank you for your faithful giving.",
  ].join("\n");

  const bodyHtml = `
                <p style="margin:0 0 16px;font-size:16px;color:${TEXT};">Dear ${escapeHtml(memberName)},</p>
                <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:${MUTED};">
                  Your monthly dues for
                  <strong style="color:${TEXT};font-weight:600;">${escapeHtml(periodLabel)}</strong>
                  ${updated ? "have been updated" : "have been recorded"}. Here is what the ministry records show:
                </p>
                ${figuresTable([
                  { label: "Amount received", value: escapeHtml(money(amount)), emphasis: true },
                  { label: "Payment method", value: escapeHtml(method) },
                  ...(recordedBy
                    ? [{ label: "Recorded by", value: escapeHtml(recordedBy) }]
                    : []),
                  ...(receiptNumber
                    ? [{ label: "Receipt number", value: escapeHtml(receiptNumber) }]
                    : []),
                ])}
                <p style="margin:22px 0 0;font-size:15px;line-height:1.6;color:${MUTED};">
                  Thank you for your faithful giving.
                </p>`;

  return {
    subject,
    text,
    html: renderEmailLayout({
      ministry,
      tag: updated ? "Dues Updated" : "Dues Received",
      heading: updated ? "Dues Updated" : "Dues Received",
      preheader: updated
        ? `${money(amount)} updated for ${periodLabel}.`
        : `${money(amount)} received for ${periodLabel}.`,
      subject,
      bodyHtml,
      footerNote: `Sent by Steward on behalf of ${ministry}. Your receipt is kept in the app.`,
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Dues rate change                                                    */
/* ------------------------------------------------------------------ */

export interface DuesChangedEmailInput {
  ministry: string;
  /** Admin-supplied headline, e.g. "Monthly dues updated". */
  title: string;
  /** Admin-supplied message. */
  body: string;
  recipientName?: string;
}

export function renderDuesChangedEmail(
  input: DuesChangedEmailInput,
): RenderedEmail {
  const { ministry, title, body, recipientName } = input;
  const subject = `${ministry} — ${title}`;
  const greeting = recipientName?.trim();

  const text = [
    ...(greeting ? [`Dear ${greeting},`, ""] : []),
    `${title}.`,
    "",
    body,
    "",
    `Open Steward for the full record.`,
  ].join("\n");

  const bodyHtml = `
                ${
                  greeting
                    ? `<p style="margin:0 0 16px;font-size:16px;color:${TEXT};">Dear ${escapeHtml(greeting)},</p>`
                    : ""
                }
                <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:${MUTED};">
                  An update to the ministry's dues has been recorded.
                </p>
                ${panel({
                  title: title,
                  bodyHtml: escapeMultiline(body),
                  tint: "#F1F9F2",
                  barColour: PRIMARY,
                  titleColour: PRIMARY_DARK,
                })}
                <p style="margin:22px 0 0;font-size:15px;line-height:1.6;color:${MUTED};">
                  Open Steward and go to Dues Settings for the full record.
                </p>`;

  return {
    subject,
    text,
    html: renderEmailLayout({
      ministry,
      tag: "Dues Update",
      heading: title,
      preheader: body,
      subject,
      bodyHtml,
      footerNote: `Sent by Steward on behalf of ${ministry}. This notice went to ministry accounts.`,
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Class submissions                                                   */
/* ------------------------------------------------------------------ */

/** Which step of the submission workflow the notice is about. */
export type SubmissionEvent = "submitted" | "accepted" | "rejected";

/* ------------------------------------------------------------------ */
/* Monthly financial report                                            */
/* ------------------------------------------------------------------ */

/**
 * The month's finances as a branded summary, with the ledger's own figures.
 *
 * Deliberately built from `MonthlyFigures` (reportCore.ts) rather than from
 * whatever a browser had loaded: the report an Administrator receives by email
 * is the same arithmetic the Dues page and the reminders use.
 */
export interface MonthlyReportEmailInput {
  ministry: string;
  figures: MonthlyFigures;
  /** Name of the attached CSV, quoted in the body so it is easy to find. */
  attachmentName?: string;
  recipientName?: string;
}

/** "75%" — collection rate, or "—" when nothing was expected. */
function rateLabel(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return "—";
  return `${Math.round(rate * 100)}%`;
}

export function renderMonthlyReportEmail(
  input: MonthlyReportEmailInput,
): RenderedEmail {
  const { ministry, figures, attachmentName } = input;
  const greeting = input.recipientName?.trim();
  const subject = `${ministry} — financial report for ${figures.label}`;
  const { dues, submissions } = figures;

  const text = [
    ...(greeting ? [`Dear ${greeting},`, ""] : []),
    `${ministry} — monthly financial report for ${figures.label}`,
    "",
    `  Total income:    ${money(figures.income)}  (${figures.incomeCount} record(s))`,
    `  Total expenses:  ${money(figures.expenses)}  (${figures.expenseCount} record(s))`,
    `  Net position:    ${money(figures.net)}`,
    "",
    "Monthly dues",
    `  Expected:        ${money(dues.expected)}`,
    `  Collected:       ${money(dues.collected)}`,
    `  Outstanding:     ${money(dues.outstanding)}  across ${dues.membersOwing} member(s)`,
    `  Collection rate: ${rateLabel(dues.rate)}`,
    "",
    "By class",
    ...figures.classes.map(
      (row) =>
        `  ${row.className.padEnd(10)} expected ${money(row.expected)} · collected ${money(row.collected)} · outstanding ${money(row.outstanding)}`,
    ),
    "",
    "Class collections",
    ...(submissions.accepted.length > 0
      ? submissions.accepted.map(
          (row) => `  ${row.className}: confirmed ${money(row.amount)}`,
        )
      : ["  No collection was confirmed for this month."]),
    ...(submissions.pending > 0
      ? [`  ${submissions.pending} submission(s) are still awaiting confirmation.`]
      : []),
    ...(submissions.rejected > 0
      ? [`  ${submissions.rejected} submission(s) were rejected.`]
      : []),
    ...(attachmentName
      ? ["", `The month's transactions are attached as ${attachmentName}.`]
      : []),
    "",
    "Open Steward for the full ledger, receipts and audit trail.",
  ].join("\n");

  const classRows = figures.classes.map((row) => [
    escapeHtml(row.className),
    escapeHtml(String(row.members)),
    escapeHtml(money(row.expected)),
    escapeHtml(money(row.collected)),
    escapeHtml(money(row.outstanding)),
  ]);

  const bodyHtml = `
                ${
                  greeting
                    ? `<p style="margin:0 0 16px;font-size:16px;color:${TEXT};">Dear ${escapeHtml(greeting)},</p>`
                    : ""
                }
                <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:${MUTED};">
                  Here is the ministry's financial report for
                  <strong style="color:${TEXT};font-weight:600;">${escapeHtml(figures.label)}</strong>,
                  taken from the records in Steward.
                </p>
                ${figuresTable([
                  { label: "Total income", value: escapeHtml(money(figures.income)) },
                  { label: "Total expenses", value: escapeHtml(money(figures.expenses)) },
                  {
                    label: "Net position",
                    value: escapeHtml(money(figures.net)),
                    emphasis: true,
                  },
                  {
                    label: "Transactions recorded",
                    value: escapeHtml(String(figures.transactionCount)),
                  },
                ])}
                ${
                  figures.incomeByCategory.length > 0
                    ? `<p style="margin:22px 0 0;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:${MUTED};font-weight:600;">Income by source</p>` +
                      figuresTable(
                        figures.incomeByCategory.slice(0, 6).map((row) => ({
                          label: escapeHtml(row.name),
                          value: escapeHtml(money(row.amount)),
                        })),
                      )
                    : ""
                }
                ${
                  figures.expenseByCategory.length > 0
                    ? `<p style="margin:22px 0 0;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:${MUTED};font-weight:600;">Expenses by category</p>` +
                      figuresTable(
                        figures.expenseByCategory.slice(0, 6).map((row) => ({
                          label: escapeHtml(row.name),
                          value: escapeHtml(money(row.amount)),
                        })),
                      )
                    : ""
                }
                <p style="margin:24px 0 0;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:${MUTED};font-weight:600;">Monthly dues</p>
                ${figuresTable([
                  { label: "Expected", value: escapeHtml(money(dues.expected)) },
                  { label: "Collected", value: escapeHtml(money(dues.collected)) },
                  {
                    label: "Outstanding",
                    value: escapeHtml(money(dues.outstanding)),
                    emphasis: true,
                  },
                  { label: "Collection rate", value: escapeHtml(rateLabel(dues.rate)) },
                ])}
                <p style="margin:14px 0 0;font-size:14px;line-height:1.6;color:${MUTED};">
                  ${dues.membersFullyPaid} member(s) paid in full ·
                  ${dues.membersOwing} still owing ·
                  ${dues.membersExcused} excused.
                </p>
                ${dataTable(
                  ["Class", "Members", "Expected", "Collected", "Outstanding"],
                  classRows,
                  ["left", "right", "right", "right", "right"],
                )}
                ${
                  submissions.accepted.length > 0 || submissions.pending > 0
                    ? panel({
                        title: "Class collections",
                        bodyHtml:
                          (submissions.accepted.length > 0
                            ? submissions.accepted
                                .map(
                                  (row) =>
                                    `${escapeHtml(row.className)} — confirmed ${escapeHtml(money(row.amount))}`,
                                )
                                .join("<br />")
                            : "No collection was confirmed for this month.") +
                          (submissions.pending > 0
                            ? `<br />${submissions.pending} submission(s) still awaiting confirmation.`
                            : "") +
                          (submissions.rejected > 0
                            ? `<br />${submissions.rejected} submission(s) were rejected.`
                            : ""),
                        tint: "#F1F9F2",
                        barColour: PRIMARY,
                        titleColour: PRIMARY_DARK,
                      })
                    : ""
                }
                ${
                  attachmentName
                    ? `<p style="margin:22px 0 0;font-size:14px;line-height:1.6;color:${MUTED};">
                        The month's transactions are attached as
                        <strong style="color:${TEXT};font-weight:600;">${escapeHtml(attachmentName)}</strong>.
                      </p>`
                    : ""
                }
                <p style="margin:12px 0 0;font-size:14px;line-height:1.6;color:${MUTED};">
                  Open Steward for the full ledger, receipts and audit trail.
                </p>`;

  return {
    subject,
    text,
    html: renderEmailLayout({
      ministry,
      tag: "Monthly Financial Report",
      heading: `${ministry} — ${figures.label}`,
      preheader: `${money(figures.income)} in, ${money(figures.expenses)} out, net ${money(figures.net)}.`,
      subject,
      bodyHtml,
      footerNote: `Sent by Steward on the 1st of each month for ${ministry}. Figures are computed from the recorded ledger; soft-deleted records are excluded.`,
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Class submission                                                    */
/* ------------------------------------------------------------------ */

export interface SubmissionEmailInput {
  ministry: string;
  event: SubmissionEvent;
  /** Class name without the word "Class", e.g. "Millison". */
  className: string;
  /** Human-readable period, e.g. "March 2026". */
  periodLabel: string;
  /** Pesewas. */
  amount: number;
  submittedBy?: string;
  /** Only for a rejection. */
  reason?: string;
  recipientName?: string;
  recipientRole?: string;
}

const SUBMISSION_COPY: Record<
  SubmissionEvent,
  { tag: string; accent: Accent; summary: string; subjectTail: string }
> = {
  submitted: {
    tag: "Submission for review",
    accent: "primary",
    summary: "A Class Leader has submitted their monthly collection for confirmation.",
    subjectTail: "submission awaiting review",
  },
  accepted: {
    tag: "Submission accepted",
    accent: "primary",
    summary:
      "The Treasurer has confirmed receipt of this collection. It is now recorded as completed.",
    subjectTail: "submission accepted",
  },
  rejected: {
    tag: "Submission rejected",
    accent: "danger",
    summary:
      "This collection was sent back for correction. Please review the reason and resubmit.",
    subjectTail: "submission rejected",
  },
};

export function renderSubmissionEmail(
  input: SubmissionEmailInput,
): RenderedEmail {
  const {
    ministry,
    event,
    className,
    periodLabel,
    amount,
    submittedBy,
    reason,
    recipientName,
    recipientRole,
  } = input;
  const copy = SUBMISSION_COPY[event];
  const classLabel = `${className} Class`;
  const subject = `${ministry} — ${classLabel} ${copy.subjectTail} (${periodLabel})`;
  const greeting = recipientName?.trim();

  const text = [
    ...(greeting ? [`Dear ${greeting},`, ""] : []),
    `${classLabel} — ${periodLabel}`,
    "",
    copy.summary,
    "",
    `  Class:  ${classLabel}`,
    `  Period: ${periodLabel}`,
    `  Amount: ${money(amount)}`,
    ...(submittedBy ? [`  Submitted by: ${submittedBy}`] : []),
    ...(reason ? ["", `Reason: ${reason}`] : []),
    "",
    "Open Steward under Class Submissions to see the full record.",
  ].join("\n");

  const rows = [
    { label: "Class", value: escapeHtml(classLabel) },
    { label: "Period", value: escapeHtml(periodLabel) },
    ...(submittedBy
      ? [{ label: "Submitted by", value: escapeHtml(submittedBy) }]
      : []),
    { label: "Amount", value: escapeHtml(money(amount)), emphasis: true },
  ];

  const bodyHtml = `
                ${
                  greeting
                    ? `<p style="margin:0 0 16px;font-size:16px;color:${TEXT};">Dear ${escapeHtml(greeting)},</p>`
                    : ""
                }
                ${
                  recipientRole
                    ? `<p style="margin:0 0 12px;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:${MUTED};font-weight:600;">${escapeHtml(
                        recipientRole,
                      )}</p>`
                    : ""
                }
                <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:${MUTED};">
                  ${escapeHtml(copy.summary)}
                </p>
                ${figuresTable(rows)}
                ${
                  reason
                    ? panel({
                        title: "Reason",
                        bodyHtml: escapeMultiline(reason),
                        tint: "#FEF6F6",
                        barColour: DANGER,
                        titleColour: DANGER,
                      })
                    : ""
                }
                <p style="margin:22px 0 0;font-size:15px;line-height:1.6;color:${MUTED};">
                  Open Steward under Class Submissions to see the full record.
                </p>`;

  return {
    subject,
    text,
    html: renderEmailLayout({
      ministry,
      tag: copy.tag,
      heading: `${classLabel} — ${periodLabel}`,
      accent: copy.accent,
      preheader: `${money(amount)} · ${classLabel} · ${periodLabel}`,
      subject,
      bodyHtml,
      footerNote: `Sent by Steward on behalf of ${ministry}.` +
        (event === "rejected"
          ? " Nothing was deleted — the rejection and its reason are in the audit log."
          : ""),
    }),
  };
}
