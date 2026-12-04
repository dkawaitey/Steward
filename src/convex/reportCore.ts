/**
 * Monthly report figures — computed on the server.
 *
 * `monthlyReports.ts` mails a report for the month that just ended, and the
 * numbers in it must match the ledger exactly. Everything here is pure, so the
 * arithmetic is unit-tested directly (see __tests__/monthlyReports.test.ts)
 * instead of only through a scheduled run.
 *
 * Money is in pesewas throughout, exactly like the records it reads — the
 * client's `src/lib/reports` view formats for display, this module formats for
 * email and CSV.
 */

import {
  computeOwing,
  type DuesPaymentRecord,
  type MemberRecord,
} from "./duesCore";

/**
 * The ministry's four classes, in ministry order.
 *
 * Mirrors the whitelist in `authz.validateClassName` — the server owns the
 * list, so a report can never invent a fifth class from a stray record.
 */
export const MINISTRY_CLASSES = [
  "Millison",
  "Reuben",
  "Romina",
  "Jacob",
] as const;

/** Positions that receive the monthly report. */
export const REPORT_RECIPIENT_POSITIONS = new Set([
  "Administrator",
  "Youth President",
  "Finance Head",
  "Treasurer",
]);

/** Human-readable schedule, shared by the cron definition and the UI. */
export const MONTHLY_REPORT_SCHEDULE = "the 1st of each month at 07:30 GMT";

/** Automation row for the last monthly-report run (see duesCore). */
export const MONTHLY_AUTOMATION_ID = "monthly-report";

/** The last monthly-report run, so Settings can show that it happened. */
export interface MonthlyReportRun {
  id: string;
  /** Month the report described, YYYY-MM. */
  period: string;
  ranAt: number;
  /** Emails queued. */
  emails: number;
  /** Roles the report was addressed to, whether or not each one has an email. */
  recipients: number;
  /** Pesewas. */
  income: number;
  expenses: number;
  net: number;
  duesCollected: number;
  outstanding: number;
  /** Why nothing was sent, or null when it was. */
  skipped: string | null;
}

export interface MonthTransaction {
  type?: string;
  /** Pesewas, non-negative. */
  amount?: number;
  /** ISO date, YYYY-MM-DD. */
  date?: string;
  category?: string;
  counterparty?: string;
  recordedBy?: string;
  notes?: string;
  reference?: string;
  deletedAt?: number | null;
}

export interface MonthSubmission {
  className?: string;
  /** Period key, YYYY-MM. */
  period?: string;
  status?: string;
  submittedAmount?: number;
  actualCollected?: number;
  deletedAt?: number | null;
}

export interface CategoryTotal {
  name: string;
  /** Pesewas. */
  amount: number;
}

export interface ClassDuesRow {
  className: string;
  /** Active members in the class, including anyone excused. */
  members: number;
  /** What the class was asked to collect (pesewas). */
  expected: number;
  /** Everything recorded for the period (pesewas). */
  collected: number;
  /** Still owed across the class (pesewas). */
  outstanding: number;
  /** Members who have covered the full amount. */
  fullyPaid: number;
}

export interface MonthlyFigures {
  /** YYYY-MM. */
  period: string;
  /** Human-readable, e.g. "August 2026". */
  label: string;
  /** Pesewas. */
  income: number;
  expenses: number;
  net: number;
  incomeCount: number;
  expenseCount: number;
  transactionCount: number;
  incomeByCategory: CategoryTotal[];
  expenseByCategory: CategoryTotal[];
  dues: {
    expected: number;
    collected: number;
    outstanding: number;
    /** Collected / expected, or null when nothing was expected. */
    rate: number | null;
    membersOwing: number;
    membersFullyPaid: number;
    membersExcused: number;
  };
  classes: ClassDuesRow[];
  submissions: {
    /** Confirmed class collections, with the amount the Treasurer accepted. */
    accepted: { className: string; amount: number }[];
    /** Awaiting the Treasurer's confirmation. */
    pending: number;
    rejected: number;
  };
  /** True when the month has anything worth reporting at all. */
  hasActivity: boolean;
}

export interface MonthlyFiguresInput {
  period: string;
  transactions: MonthTransaction[];
  members: MemberRecord[];
  payments: DuesPaymentRecord[];
  submissions: MonthSubmission[];
  /** Dues amount that applied to the period (pesewas). */
  dueAmount: number;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * The month a report covers: the one that has just ended.
 *
 * A report for the current month would always be partial, so the scheduled run
 * on the 1st describes the month before it.
 */
export function previousPeriod(now: number = Date.now()): string {
  const date = new Date(now);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - 1);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}`;
}

/** First and last ISO dates of a period, for range filtering. */
export function monthBounds(period: string): { from: string; to: string } {
  const [year, month] = period.split("-").map(Number);
  if (!year || !month) return { from: `${period}-01`, to: `${period}-31` };
  // Day 0 of the following month is the last day of this one.
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${period}-01`, to: `${period}-${pad(lastDay)}` };
}

/** Whether an ISO date (YYYY-MM-DD) falls in a period (YYYY-MM). */
export function isInPeriod(
  date: string | undefined | null,
  period: string,
): boolean {
  return typeof date === "string" && date.slice(0, 7) === period;
}

/** "2026-08" → "August 2026" (falls back to the raw key). */
export function periodName(period: string): string {
  const [year, month] = period.split("-");
  const name = MONTH_NAMES[Number(month) - 1];
  if (!year || !name) return period;
  return `${name} ${year}`;
}

/** Category totals for one direction, largest first. */
function categoryTotals(
  entries: Map<string, number>,
): CategoryTotal[] {
  return [...entries.entries()]
    .map(([name, amount]) => ({ name, amount }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}

/**
 * Every figure the monthly report quotes, derived from the records alone.
 *
 * Deleted records are excluded everywhere (a soft-deleted payment was
 * corrected, so it must not appear in a report), waived members count as
 * excused rather than owing, and expected dues are only counted when the
 * ministry has actually configured an amount for the period.
 */
export function buildMonthlyFigures(
  input: MonthlyFiguresInput,
): MonthlyFigures {
  const { period, transactions, members, payments, submissions, dueAmount } =
    input;

  const monthTransactions = transactions.filter(
    (t) => !t.deletedAt && isInPeriod(t.date, period),
  );

  let income = 0;
  let expenses = 0;
  let incomeCount = 0;
  let expenseCount = 0;
  const incomeMap = new Map<string, number>();
  const expenseMap = new Map<string, number>();
  for (const transaction of monthTransactions) {
    const amount = transaction.amount ?? 0;
    const category = (transaction.category ?? "").trim() || "Uncategorised";
    if (transaction.type === "income") {
      income += amount;
      incomeCount += 1;
      incomeMap.set(category, (incomeMap.get(category) ?? 0) + amount);
    } else {
      expenses += amount;
      expenseCount += 1;
      expenseMap.set(category, (expenseMap.get(category) ?? 0) + amount);
    }
  }

  // ── Dues ──────────────────────────────────────────────────────────
  // Two different populations, on purpose:
  //   * who was asked to pay — active members, minus anyone excused;
  //   * whose money arrived — every member, because a payment is income even
  //     if the person has since gone inactive. So `collected` can be higher
  //     than `expected`, and the report says so rather than hiding it.
  const roster = members.filter((m) => m.id && !m.deletedAt);
  const active = roster.filter((m) => m.membershipStatus === "active");
  const excused = new Set<string>();
  const paidByMember = new Map<string, number>();
  for (const payment of payments) {
    if (!payment?.memberId) continue;
    if (payment.period !== period) continue;
    if (payment.deletedAt != null) continue;
    if (payment.waived) {
      excused.add(payment.memberId);
      continue;
    }
    paidByMember.set(
      payment.memberId,
      (paidByMember.get(payment.memberId) ?? 0) + (payment.amountPaid ?? 0),
    );
  }

  const classes = new Set<string>(MINISTRY_CLASSES);
  for (const member of active) {
    if (member.className?.trim()) classes.add(member.className.trim());
  }

  const classRows: ClassDuesRow[] = [...classes].map((className) => {
    const inClass = (m: MemberRecord) => (m.className ?? "").trim() === className;
    const asked = active.filter(inClass);
    const excusedCount = asked.filter((m) => excused.has(m.id as string)).length;
    // An excused member was never asked to pay, so they don't inflate the
    // target the collection rate is measured against.
    const expected =
      dueAmount > 0 ? (asked.length - excusedCount) * dueAmount : 0;
    let collected = 0;
    let outstanding = 0;
    let fullyPaid = 0;
    for (const member of roster.filter(inClass)) {
      collected += paidByMember.get(member.id as string) ?? 0;
    }
    for (const member of asked) {
      const id = member.id as string;
      if (excused.has(id)) continue;
      const paid = paidByMember.get(id) ?? 0;
      if (dueAmount > 0 && paid >= dueAmount) fullyPaid += 1;
      else if (dueAmount > paid) outstanding += dueAmount - paid;
    }
    return {
      className,
      members: asked.length,
      expected,
      collected,
      outstanding,
      fullyPaid,
    };
  });

  // Owing members come from the same helper the reminders use, so the report
  // and the reminder emails can never disagree about who still owes.
  const owing = computeOwing(members, payments, period, dueAmount);

  const expected = classRows.reduce((sum, row) => sum + row.expected, 0);
  const collected = classRows.reduce((sum, row) => sum + row.collected, 0);
  const outstanding = owing.reduce((sum, member) => sum + member.outstanding, 0);

  // ── Submissions ───────────────────────────────────────────────────
  const accepted: { className: string; amount: number }[] = [];
  let pending = 0;
  let rejected = 0;
  for (const submission of submissions) {
    if (!submission || submission.deletedAt) continue;
    if (submission.period !== period) continue;
    if (submission.status === "Accepted") {
      accepted.push({
        className: submission.className ?? "Unassigned",
        amount: submission.submittedAmount ?? submission.actualCollected ?? 0,
      });
    } else if (submission.status === "Submitted") {
      pending += 1;
    } else if (submission.status === "Rejected") {
      rejected += 1;
    }
  }

  return {
    period,
    label: periodName(period),
    income,
    expenses,
    net: income - expenses,
    incomeCount,
    expenseCount,
    transactionCount: monthTransactions.length,
    incomeByCategory: categoryTotals(incomeMap),
    expenseByCategory: categoryTotals(expenseMap),
    dues: {
      expected,
      collected,
      outstanding,
        // Can read above 100% when someone outside the active roster paid — the
      // amounts are shown alongside, so the figure is never the only clue.
      rate: expected > 0 ? collected / expected : null,
      membersOwing: owing.length,
      membersFullyPaid: classRows.reduce((sum, row) => sum + row.fullyPaid, 0),
      membersExcused: roster.filter((m) => excused.has(m.id as string)).length,
    },
    classes: classRows,
    submissions: { accepted, pending, rejected },
    hasActivity:
      monthTransactions.length > 0 ||
      collected > 0 ||
      accepted.length > 0 ||
      pending > 0,
  };
}

/** Quote a CSV cell when it could otherwise break the row. */
export function csvCell(value: string): string {
  const text = String(value ?? "");
  if (!/[",\n\r;]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Pesewas → a plain decimal for a spreadsheet, e.g. "12.50". */
export function csvAmount(pesewas: number): string {
  return (pesewas / 100).toFixed(2);
}

/**
 * The month's transactions as CSV, with totals underneath.
 *
 * Attached to the report email so the figures can be checked row by row, and
 * so a Finance Head can work in a spreadsheet without asking for an export.
 * The totals block is left as rows rather than a merged cell — every
 * spreadsheet reads it, and nothing is lost when it is re-imported.
 */
export function buildMonthlyReportCsv(
  transactions: MonthTransaction[],
  period: string,
): string {
  const rows = transactions
    .filter((t) => !t.deletedAt && isInPeriod(t.date, period))
    .sort((a, b) =>
      (a.date ?? "").localeCompare(b.date ?? "") ||
      (a.reference ?? "").localeCompare(b.reference ?? ""),
    );

  const lines: string[] = [
    [
      "Reference",
      "Date",
      "Type",
      "Category",
      "Counterparty",
      "Amount (GHS)",
      "Recorded by",
      "Notes",
    ]
      .map(csvCell)
      .join(","),
  ];

  let income = 0;
  let expenses = 0;
  for (const transaction of rows) {
    const amount = transaction.amount ?? 0;
    if (transaction.type === "income") income += amount;
    else expenses += amount;
    lines.push(
      [
        transaction.reference ?? "",
        transaction.date ?? "",
        (transaction.type ?? "").toUpperCase(),
        transaction.category ?? "",
        transaction.counterparty ?? "",
        csvAmount(amount),
        transaction.recordedBy ?? "",
        transaction.notes ?? "",
      ]
        .map(csvCell)
        .join(","),
    );
  }

  lines.push("");
  lines.push(
    ["", "", "TOTAL INCOME", "", "", csvAmount(income), "", ""]
      .map(csvCell)
      .join(","),
  );
  lines.push(
    ["", "", "TOTAL EXPENSES", "", "", csvAmount(expenses), "", ""]
      .map(csvCell)
      .join(","),
  );
  lines.push(
    ["", "", "NET", "", "", csvAmount(income - expenses), "", ""]
      .map(csvCell)
      .join(","),
  );

  return lines.join("\r\n");
}
