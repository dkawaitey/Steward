/**
 * Dues period helpers + aggregation.
 *
 * Expected dues are never hard-coded: the configured monthly dues amount (in
 * AppSettings) drives every calculation. Historical periods keep the amount
 * that applied to them via the dues change history.
 */

import type { AppSettings, DuesPayment, Member } from "./db";
import { normalizePosition } from "./roles";

export type DuesStatus = "Paid" | "Partially Paid" | "Owing" | "Waived" | "Not Due";

export const PAYMENT_METHODS = ["Cash", "Mobile Money", "Bank Transfer", "Other"] as const;

/** Current period key, YYYY-MM. */
export function currentPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function periodFromDate(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function shiftPeriod(period: string, months: number): string {
  const [y, m] = period.split("-").map(Number);
  const d = new Date(y, m - 1 + months, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** "March 2026" */
export function periodLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  if (!y || !m) return period;
  const name = new Date(y, m - 1, 1).toLocaleString("en-GB", { month: "long" });
  return `${name} ${y}`;
}

/** "Mar 26" */
export function periodShort(period: string): string {
  const [y, m] = period.split("-").map(Number);
  if (!y || !m) return period;
  const name = new Date(y, m - 1, 1).toLocaleString("en-GB", { month: "short" });
  return `${name} ${String(y).slice(2)}`;
}

/**
 * Is this member billed for the period?
 *
 * Members added mid-term carry the first period they are billed for (set when
 * they are added: back-billed, joining month, or the month after). Records
 * written before that field existed have no start period, and keep the original
 * behaviour — billed for every period.
 */
export function isBilledFor(
  period: string,
  member: Pick<Member, "duesStartPeriod">,
): boolean {
  const start = member.duesStartPeriod;
  if (!start) return true;
  return period >= start;
}

/**
 * The receipt a dues payment issues.
 *
 * The class and name on the receipt come from the member record, never from
 * the caller, so a receipt can never claim another class. The server checks
 * this again when the receipt is written (`convex/data.ts`), resolving the
 * class from the payment's member.
 */
export function duesReceiptFields(
  record: Pick<DuesPayment, "period">,
  member: Pick<Member, "memberId" | "name" | "className"> | null | undefined,
): { reference: string; memberName?: string; className?: string } {
  return {
    reference: member
      ? `${member.memberId} · ${record.period}`
      : `DUES-${record.period}`,
    ...(member?.name ? { memberName: member.name } : {}),
    ...(member?.className ? { className: member.className } : {}),
  };
}

/** Positions that may also serve as Class Leader of their own class. */
const DUAL_ROLE_POSITIONS = new Set(["Administrator", "Finance Head", "Treasurer"]);

/** The member who leads a class, if one is on the register. */
type LeaderCandidate = Pick<
  Member,
  "name" | "className" | "leadershipPosition" | "alsoClassLeader" | "deletedAt"
>;

/**
 * The Class Leader of a class — the person who collects its dues.
 *
 * A dedicated Class Leader is preferred; an Administrator, Finance Head or
 * Treasurer who also carries Class Leader duties for their class counts when no
 * dedicated leader is on the register. Deleted members never lead.
 */
export function classLeaderFor<T extends LeaderCandidate>(
  members: readonly T[],
  className: string,
): T | null {
  if (!className) return null;
  const leaders = members.filter((m) => {
    if (m.deletedAt || m.className !== className) return false;
    const position = normalizePosition(m.leadershipPosition);
    if (position === "Class Leader") return true;
    return m.alsoClassLeader === true && position !== null && DUAL_ROLE_POSITIONS.has(position);
  });
  if (leaders.length === 0) return null;
  return (
    leaders.find((m) => normalizePosition(m.leadershipPosition) === "Class Leader") ??
    leaders[0]
  );
}

/**
 * The name printed as "Received by" on a class's dues receipt.
 *
 * Dues are received by the class's Class Leader even when an Administrator
 * records the payment on the class's behalf, so the receipt credits the person
 * who actually collected the money.
 */
export function classLeaderNameFor(
  members: readonly LeaderCandidate[],
  className: string,
): string | null {
  const leader = classLeaderFor(members, className);
  return leader?.name.trim() || null;
}

/** The dues amount that applied to a given period (pesewas). */
export function duesAmountFor(period: string, settings: AppSettings): number {
  const history = [...settings.duesHistory].sort((a, b) =>
    a.effectiveFrom.localeCompare(b.effectiveFrom),
  );
  let amount = settings.monthlyDues;
  for (let i = 0; i < history.length; i++) {
    const change = history[i];
    if (change.effectiveFrom <= period) {
      amount = change.newAmount;
    } else {
      // Period is before the first change → the pre-change amount applies.
      if (i === 0) amount = change.previousAmount;
      break;
    }
  }
  return amount;
}

export interface DuesRow {
  member: Member;
  /** Amount due for the period (pesewas). */
  due: number;
  /** Sum of all payments in the period (pesewas). */
  paid: number;
  balance: number;
  status: DuesStatus;
  payments: DuesPayment[];
}

export function memberDuesRows(
  members: Member[],
  payments: DuesPayment[],
  period: string,
  settings: AppSettings,
): DuesRow[] {
  const due = duesAmountFor(period, settings);
  return members
    .filter((m) => m.deletedAt === null)
    .map((member) => {
      const rows = payments.filter(
        (p) => p.memberId === member.id && p.period === period && p.deletedAt === null,
      );
      const paid = rows.reduce((sum, p) => sum + p.amountPaid, 0);
      const waived = rows.some((p) => p.waived);
      // A member added later is not in arrears for months before their first
      // billed period, so those months carry no due at all.
      const billed = isBilledFor(period, member);
      const owed = billed ? due : 0;
      let status: DuesStatus;
      if (!billed || member.membershipStatus !== "active") status = "Not Due";
      else if (waived) status = "Waived";
      else if (paid >= owed && owed > 0) status = "Paid";
      else if (paid > 0) status = "Partially Paid";
      else status = "Owing";
      return { member, due: owed, paid, balance: owed - paid, status, payments: rows };
    });
}

export interface ClassDuesSummary {
  className: string;
  activeMembers: number;
  expected: number;
  collected: number;
  outstanding: number;
  percentage: number;
}

const CLASS_ORDER = ["Millison", "Reuben", "Romina", "Jacob"];

export function classDuesSummaries(
  members: Member[],
  payments: DuesPayment[],
  period: string,
  settings: AppSettings,
): ClassDuesSummary[] {
  const due = duesAmountFor(period, settings);
  const classes = CLASS_ORDER.filter((c) =>
    members.some((m) => m.className === c && m.deletedAt === null),
  );
  return classes.map((className) => {
    const roster = members.filter(
      (m) => m.className === className && m.deletedAt === null && m.membershipStatus === "active",
    );
    // Only members whose billing has started are expected to pay this period;
    // a payment they make anyway still counts as money collected.
    const billedRoster = roster.filter((m) => isBilledFor(period, m));
    const activeMembers = billedRoster.length;
    const expected = activeMembers * due;
    const memberIds = new Set(roster.map((m) => m.id));
    const collected = payments
      .filter(
        (p) => p.deletedAt === null && p.period === period && memberIds.has(p.memberId) && !p.waived,
      )
      .reduce((sum, p) => sum + p.amountPaid, 0);
    const outstanding = expected - collected;
    const percentage = expected > 0 ? Math.round((collected / expected) * 100) : 0;
    return { className, activeMembers, expected, collected, outstanding, percentage };
  });
}
