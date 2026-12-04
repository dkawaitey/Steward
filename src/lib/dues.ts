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
const DUAL_ROLE_POSITIONS = new Set([
  "Administrator",
  "Finance Head",
  "Treasurer",
  "Secretary",
  "Organizer",
  "Evangelism Coordinator",
]);

/** The member who leads a class, if one is on the register. */
type LeaderCandidate = Pick<
  Member,
  "name" | "className" | "leadershipPosition" | "alsoClassLeader" | "deletedAt"
> & {
  id?: string;
  memberId?: string;
  createdAt?: number;
};

/**
 * How strongly a member leads: a dedicated Class Leader (0) outranks an
 * Administrator/Finance Head/Treasurer who also carries the duties (1).
 */
function leaderKind(member: {
  leadershipPosition?: string | null;
  alsoClassLeader?: boolean | null;
}): 0 | 1 | null {
  const position = normalizePosition(member.leadershipPosition);
  if (position === "Class Leader") return 0;
  if (member.alsoClassLeader === true && position !== null && DUAL_ROLE_POSITIONS.has(position)) {
    return 1;
  }
  return null;
}

/** True when the member counts as a Class Leader of their class. */
export function countsAsClassLeader(member: {
  leadershipPosition?: string | null;
  alsoClassLeader?: boolean | null;
}): boolean {
  return leaderKind(member) !== null;
}

/**
 * Total order between two leaders of the same class, so a class with more than
 * one leader always credits the same person: a dedicated Class Leader first,
 * then the earliest registered, then membership ID and name as final
 * tie-breakers. The order never depends on where a member sits in the list.
 */
function compareLeaders(a: LeaderCandidate, b: LeaderCandidate): number {
  const kind = (leaderKind(a) ?? 2) - (leaderKind(b) ?? 2);
  if (kind !== 0) return kind;
  const registered = (a.createdAt ?? Number.MAX_SAFE_INTEGER) - (b.createdAt ?? Number.MAX_SAFE_INTEGER);
  if (registered !== 0) return registered;
  const id = (a.memberId ?? "").localeCompare(b.memberId ?? "");
  if (id !== 0) return id;
  return a.name.localeCompare(b.name);
}

/**
 * The Class Leader of a class — the person who collects its dues.
 *
 * A dedicated Class Leader is preferred; an Administrator, Finance Head or
 * Treasurer who also carries Class Leader duties for their class counts when no
 * dedicated leader is on the register. Deleted members never lead. When a class
 * has more than one leader, the earliest registered is chosen (see
 * `compareLeaders`), so the receipt's "Received by" never depends on the order
 * the members happened to load in.
 */
export function classLeaderFor<T extends LeaderCandidate>(
  members: readonly T[],
  className: string,
): T | null {
  if (!className) return null;
  const leaders = members.filter(
    (m) => !m.deletedAt && m.className === className && leaderKind(m) !== null,
  );
  if (leaders.length === 0) return null;
  return [...leaders].sort(compareLeaders)[0];
}

/** The fields that decide whether a member leads a class. */
export interface ClassLeaderCandidate {
  id?: string | null;
  className: string;
  leadershipPosition?: string | null;
  alsoClassLeader?: boolean | null;
}

/**
 * The other members who already lead the same class as `candidate`.
 *
 * Used to warn when a second Class Leader is saved for a class, since dues
 * receipts can only credit one of them. The candidate itself is excluded, so
 * editing an existing leader does not report a conflict with themselves.
 */
export function otherClassLeaders<T extends LeaderCandidate>(
  members: readonly T[],
  candidate: ClassLeaderCandidate,
): T[] {
  if (!candidate.className || leaderKind(candidate) === null) return [];
  return members.filter(
    (m) =>
      !m.deletedAt &&
      m.className === candidate.className &&
      leaderKind(m) !== null &&
      (candidate.id == null || m.id !== candidate.id),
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

/**
 * Consecutive recorded dues periods a dormant member must cover to come back.
 *
 * The automatic dormancy rule (`convex/duesMaintenance.ts`) puts a member out
 * after three whole months with no record at all, so the way back is the same
 * three months — this time covered by a payment (or a waiver). One payment on
 * top of months with nothing recorded is not enough; the streak has to reach
 * back from the payment being recorded.
 */
export const REACTIVATION_PAY_COUNT = 3;

/**
 * The consecutive recorded periods ending at `endPeriod`, newest first.
 *
 * Walks back from `endPeriod` and stops at the first month with no record, at
 * the member's own first billed period, or at the lookback limit. A waived
 * period counts as recorded (the member was excused, not forgotten), and a
 * recycle-bin payment does not count at all.
 */
export function consecutiveRecordedPeriods(
  member: Pick<Member, "id" | "duesStartPeriod">,
  payments: readonly Pick<DuesPayment, "memberId" | "period" | "deletedAt">[],
  endPeriod: string,
  options: { maxPeriods?: number } = {},
): string[] {
  const limit = options.maxPeriods ?? 12;
  const recorded = new Set<string>();
  for (const payment of payments) {
    if (!payment) continue;
    if (payment.memberId !== member.id) continue;
    if (payment.deletedAt !== null) continue;
    if (!payment.period) continue;
    recorded.add(payment.period);
  }

  const covered: string[] = [];
  let period = endPeriod;
  for (let i = 0; i < limit; i++) {
    if (member.duesStartPeriod && period < member.duesStartPeriod) break;
    if (!recorded.has(period)) break;
    covered.push(period);
    period = shiftPeriod(period, -1);
  }
  return covered;
}

/**
 * Whether recording dues brings an inactive member back to the register.
 *
 * The automatic dormancy rule is what puts a member out, and a manual decision
 * always wins: someone an Administrator deactivated by hand stays inactive
 * until that same button puts them back. A member the automation put out comes
 * back once `REACTIVATION_PAY_COUNT` consecutive periods are recorded, ending
 * with the period just paid — otherwise nothing would ever bring them back,
 * since their months are not expected and no one would be asked to pay for
 * them.
 */
export function reactivatesOnPayment(
  member: Pick<
    Member,
    "id" | "duesStartPeriod" | "membershipStatus" | "membershipStatusManual" | "deletedAt"
  >,
  payments: readonly Pick<DuesPayment, "memberId" | "period" | "deletedAt">[],
  period: string,
): boolean {
  if (member.deletedAt !== null) return false;
  if (member.membershipStatus !== "inactive") return false;
  if (member.membershipStatusManual === true) return false;
  const covered = consecutiveRecordedPeriods(member, payments, period, {
    maxPeriods: REACTIVATION_PAY_COUNT,
  });
  return covered.length >= REACTIVATION_PAY_COUNT;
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
