/**
 * Shared dues helpers for the server-side notification pipelines
 * (`push.ts` for user-triggered sends, `reminders.ts` for the scheduled
 * weekly run).
 *
 * These mirror `src/lib/dues.ts` on the client. The client decides what the
 * UI shows, but the server always recomputes the figures it puts into an
 * email or notification, so a stale client can never chase a member for dues
 * they have already paid, or message a class that isn't theirs.
 *
 * Everything here is pure except the three `load*` readers, which are kept
 * deliberately loose (`ctx: any`) so both query and mutation contexts are
 * accepted — the same approach used in `push.ts`.
 */

export interface MemberRecord {
  id?: string;
  name?: string;
  email?: string;
  phone?: string;
  className?: string;
  leadershipPosition?: string;
  accountLinkedEmail?: string | null;
  alsoClassLeader?: boolean;
  membershipStatus?: string;
  /** First dues period (YYYY-MM) the member is billed for. */
  duesStartPeriod?: string | null;
  /** Set when the member sits in the recycle bin. */
  deletedAt?: number | null;
  /** Set when an Administrator chose the member's status by hand. */
  membershipStatusManual?: boolean;
}

export interface DuesSettingsRecord {
  monthlyDues?: number;
  ministryName?: string;
  paymentInstructions?: string;
  duesHistory?: {
    previousAmount: number;
    newAmount: number;
    effectiveFrom: string;
  }[];
}

export interface DuesPaymentRecord {
  memberId?: string;
  /** Period key, YYYY-MM. */
  period?: string;
  amountPaid?: number;
  waived?: boolean;
  deletedAt?: number | null;
}

/** A member who still owes for a period, with the server-computed figures. */
export interface OwingMember {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  className?: string;
  /** Everything recorded for the period (pesewas). */
  paid: number;
  /** due − paid, never negative (pesewas). */
  outstanding: number;
}

/**
 * Singleton row describing the last automatic reminder run, so the Settings
 * page can show that the scheduled sends are actually happening.
 */
export const AUTOMATION_COLLECTION = "automation";
export const AUTOMATION_ID = "weekly-dues-reminders";

export interface AutomationRecord {
  id: string;
  /** Period the run belonged to, YYYY-MM. */
  period: string;
  ranAt: number;
  owingMembers: number;
  pushes: number;
  emails: number;
}

/** Human-readable schedule, shared by the cron definitions and the UI. */
export const WEEKLY_REMINDER_SCHEDULE = "Mondays & Thursdays at 07:00 GMT";

const DEFAULT_MINISTRY = "Gethsemane Youth Ministry";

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

/** Longest message we build for a single reminder. */
export const SMS_LIMIT = 300;

/** "2026-03" → "March 2026" (falls back to the raw key). */
export function periodLabel(period: string): string {
  const [year, month] = period.split("-");
  const index = Number(month) - 1;
  if (!year || !MONTH_NAMES[index]) return period;
  return `${MONTH_NAMES[index]} ${year}`;
}

/** Pesewas → "GHS 12.50". */
export function money(pesewas: number): string {
  return `GHS ${(pesewas / 100).toFixed(2)}`;
}

/**
 * The ministry's current dues period, YYYY-MM.
 *
 * Ghana runs on GMT (UTC+0) all year, so the UTC calendar is the ministry
 * calendar and the scheduled runs need no offset arithmetic.
 */
export function currentPeriod(now: number = Date.now()): string {
  const date = new Date(now);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Shift a period key (YYYY-MM) by whole months. */
export function shiftPeriod(period: string, months: number): string {
  const [year, month] = period.split("-").map(Number);
  if (!year || !month) return period;
  const date = new Date(Date.UTC(year, month - 1 + months, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The last dues period that has fully closed — the previous calendar month. */
export function lastClosedPeriod(now: number = Date.now()): string {
  return shiftPeriod(currentPeriod(now), -1);
}

/**
 * How many dues months a member went without a single record.
 *
 * Walks back from `endPeriod` and stops at the first month with a record, at
 * the member's own first billed period, or at the lookback limit. A waived
 * period counts as recorded (the member was excused, not forgotten), and a
 * recycle-bin payment does not count at all. These are the months the automatic
 * dormancy rule counts.
 */
export function consecutiveMissedPeriods(
  member: MemberRecord,
  payments: DuesPaymentRecord[],
  endPeriod: string,
  options: { maxPeriods?: number } = {},
): string[] {
  const limit = options.maxPeriods ?? 12;
  const recorded = new Set<string>();
  for (const payment of payments) {
    if (!payment) continue;
    if (!member.id || payment.memberId !== member.id) continue;
    if (payment.deletedAt != null) continue;
    if (!payment.period) continue;
    recorded.add(payment.period);
  }

  const missed: string[] = [];
  let period = endPeriod;
  for (let i = 0; i < limit; i++) {
    if (member.duesStartPeriod && period < member.duesStartPeriod) break;
    if (recorded.has(period)) break;
    missed.push(period);
    period = shiftPeriod(period, -1);
  }
  return missed;
}

/** Consecutive missed periods before a member is automatically inactive. */
export const AUTO_INACTIVE_MISSED_PERIODS = 3;

/**
 * Consecutive recorded periods a dormant member must cover to be reactivated.
 *
 * The mirror of `REACTIVATION_PAY_COUNT` in `src/lib/dues.ts`: dormancy costs
 * three whole months with no record, and coming back takes the same three
 * months covered. The server applies the rule itself when a payment is written
 * (`data.ts`), so it does not depend on the client having done the arithmetic.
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
  member: Pick<MemberRecord, "id" | "duesStartPeriod">,
  payments: DuesPaymentRecord[],
  endPeriod: string,
  options: { maxPeriods?: number } = {},
): string[] {
  if (!member.id) return [];
  const limit = options.maxPeriods ?? 12;
  const recorded = new Set<string>();
  for (const payment of payments) {
    if (!payment) continue;
    if (payment.memberId !== member.id) continue;
    if (payment.deletedAt != null) continue;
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

/** UTC calendar day, used to keep automatic runs to one per day. */
export function utcDayKey(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

/**
 * The dues amount that applied to a period (pesewas) — the most recent change
 * with `effectiveFrom <= period` wins; a period before the first change keeps
 * the pre-change amount.
 */
export function duesAmountForPeriod(
  settings: DuesSettingsRecord | null,
  period: string,
): number {
  if (!settings) return 0;
  const history = [...(settings.duesHistory ?? [])].sort((a, b) =>
    a.effectiveFrom.localeCompare(b.effectiveFrom),
  );
  let amount = settings.monthlyDues ?? 0;
  for (let i = 0; i < history.length; i++) {
    const change = history[i];
    if (change.effectiveFrom <= period) {
      amount = change.newAmount;
    } else {
      if (i === 0) amount = change.previousAmount;
      break;
    }
  }
  return amount;
}

export function resolveMinistryName(
  settings: DuesSettingsRecord | null,
): string {
  return settings?.ministryName?.trim() || DEFAULT_MINISTRY;
}

/**
 * Domains that can never receive mail. The Shepherd import creates records
 * with `@shepherd.local` addresses; those are internal placeholders, and
 * mailing them only produces bounces (and burns Brevo quota).
 */
const UNDELIVERABLE_DOMAINS = [
  ".local",
  ".localhost",
  ".internal",
  ".invalid",
  ".test",
  ".example",
];

/**
 * The address to send to, or null when there is nothing deliverable.
 *
 * Every notification pipeline filters recipients through this, so a member
 * record with a placeholder or malformed address is skipped instead of being
 * counted as "notified" while the message bounces.
 */
export function deliverableEmail(raw?: string | null): string | null {
  const address = (raw ?? "").trim();
  if (!address || /\s/.test(address)) return null;
  const at = address.lastIndexOf("@");
  if (at <= 0 || at === address.length - 1) return null;
  const domain = address.slice(at + 1).toLowerCase();
  if (!domain.includes(".")) return null;
  if (UNDELIVERABLE_DOMAINS.some((suffix) => domain.endsWith(suffix))) return null;
  return address;
}

/** Trim a message to a single SMS segment where possible. */
export function clampSms(text: string, limit = SMS_LIMIT): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= limit) return flat;
  const cut = flat.slice(0, limit - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/**
 * Find the member a login email belongs to. The explicit account link wins;
 * the member's own email field is the fallback.
 */
export function memberByEmail(
  members: MemberRecord[],
  email?: string | null,
): MemberRecord | null {
  if (!email) return null;
  const needle = email.trim().toLowerCase();
  const byLinked = members.find(
    (m) =>
      m.accountLinkedEmail &&
      m.accountLinkedEmail.trim().toLowerCase() === needle,
  );
  if (byLinked) return byLinked;
  return (
    members.find(
      (m) => m.email && m.email.trim().toLowerCase() === needle,
    ) ?? null
  );
}

/**
 * Members who still owe for a period, decided from the records alone.
 *
 * Excluded: members who are not active, who are in the recycle bin, who were
 * excused (waived) for the period, and anyone whose recorded payments already
 * cover the due amount. Nothing is owed until the ministry has configured a
 * dues amount, so a zero amount matches nobody — that stops a scheduled run
 * from asking a whole class to pay GHS 0.00.
 */
export function computeOwing(
  members: MemberRecord[],
  payments: DuesPaymentRecord[],
  period: string,
  dueAmount: number,
): OwingMember[] {
  if (!(dueAmount > 0)) return [];

  const paidByMember = new Map<string, number>();
  const waivedMembers = new Set<string>();
  for (const payment of payments) {
    if (!payment) continue;
    if (payment.period !== period) continue;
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

  const owing: OwingMember[] = [];
  for (const member of members) {
    if (!member.id) continue;
    if (member.deletedAt) continue;
    if (member.membershipStatus !== "active") continue;
    // Billing starts at a member's own first period: a late joiner is not in
    // arrears for months before they were billed.
    if (member.duesStartPeriod && period < member.duesStartPeriod) continue;
    if (waivedMembers.has(member.id)) continue;
    const paid = paidByMember.get(member.id) ?? 0;
    if (paid >= dueAmount) continue;
    owing.push({
      id: member.id,
      name: member.name ?? "Member",
      ...(member.email ? { email: member.email } : {}),
      ...(member.phone ? { phone: member.phone } : {}),
      ...(member.className ? { className: member.className } : {}),
      paid,
      outstanding: dueAmount - paid,
    });
  }
  return owing;
}

/** A member still owing in a class, with the balance the records support. */
export interface OwingClassMember {
  member: MemberRecord;
  /** Everything recorded for the period (pesewas). */
  paid: number;
}

/**
 * Owing members of one class, from a caller-supplied candidate list.
 *
 * Used by the manual reminder trigger. The class is checked here, against the
 * member record, rather than trusted from the request: a Class Leader can only
 * ever chase their own class, and an org-level sender only the class the page
 * was switched to. The same record rules as `computeOwing` apply, so a stale
 * or hand-made list can never chase someone who has paid, been excused, left,
 * been deleted or is not billed yet.
 */
export function owingInClass(
  members: MemberRecord[],
  payments: DuesPaymentRecord[],
  period: string,
  dueAmount: number,
  candidateIds: Iterable<string>,
  className: string,
): Map<string, OwingClassMember> {
  const owing = new Map<string, OwingClassMember>();
  // Nobody owes anything until a monthly amount is configured.
  if (!(dueAmount > 0)) return owing;

  const wanted = new Set(candidateIds);
  const paidByMember = new Map<string, number>();
  const waivedMembers = new Set<string>();
  for (const payment of payments) {
    if (!payment) continue;
    if (payment.period !== period) continue;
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

  for (const member of members) {
    if (!member.id || !wanted.has(member.id)) continue;
    if (member.className !== className) continue;
    if (member.deletedAt) continue;
    if (member.membershipStatus !== "active") continue;
    if (member.duesStartPeriod && period < member.duesStartPeriod) continue;
    if (waivedMembers.has(member.id)) continue;
    const paid = paidByMember.get(member.id) ?? 0;
    if (paid >= dueAmount) continue;
    owing.set(member.id, { member, paid });
  }
  return owing;
}

/** The fields of a recorded dues payment the notification is built from. */
export interface RecordedDuesPayment {
  amountPaid?: number;
  waived?: boolean;
  deletedAt?: number | null;
  period?: string;
  method?: string;
  recordedBy?: string;
}

/** The device notification a recorded dues payment sends to its member. */
export interface DuesPaymentNotice {
  /** The member's linked login, normalised — the only device that receives it. */
  address: string;
  title: string;
  body: string;
}

/**
 * Whether a caller may notify about this member's payment.
 *
 * Org-level roles carry no class scope and may notify any class; a Class
 * Leader is confined to their own. A member with no class matches no scope.
 */
export function paymentNoticeInScope(
  classScope: string | null,
  member: MemberRecord,
): boolean {
  return !classScope || member.className === classScope;
}

/** The facts and wording of a recorded-payment notice, independent of channel. */
export interface DuesPaymentSummary {
  /** Pesewas actually received. */
  amount: number;
  /** Period key, YYYY-MM, or empty when the record has none. */
  period: string;
  /** Human-readable period, or empty when the record has none. */
  periodLabel: string;
  method: string;
  /** First name of the person who recorded the payment. */
  recordedBy: string;
  receiptNumber: string | null;
  title: string;
  /** One-line detail: amount · method · recorded by … · receipt …. */
  detail: string;
}

/** Whether the notice is for a newly recorded payment or a correction. */
export type DuesPaymentNoticeKind = "recorded" | "updated";

/**
 * Build the facts of a recorded dues payment, or null when nothing is sent.
 *
 * Waived, soft-deleted and zero-value payments produce no notice. Every figure
 * quoted comes from the recorded payment rather than from the caller, so the
 * same facts drive the push notice and the receipt email.
 */
export function duesPaymentSummary(
  payment: RecordedDuesPayment,
  receiptNumber: string | null,
  kind: DuesPaymentNoticeKind = "recorded",
): DuesPaymentSummary | null {
  if (payment.deletedAt != null || payment.waived === true) return null;
  const amount =
    typeof payment.amountPaid === "number" ? payment.amountPaid : 0;
  if (!(amount > 0)) return null;

  const period = typeof payment.period === "string" ? payment.period : "";
  const method =
    typeof payment.method === "string" && payment.method.trim()
      ? payment.method.trim()
      : "Cash";
  // The payment record keeps the recorder's full name (it is stamped on the
  // official receipt), but a notice names them the way the app does: first
  // name only.
  const recordedBy =
    typeof payment.recordedBy === "string"
      ? (payment.recordedBy.trim().split(/\s+/)[0] ?? "")
      : "";
  const detail = [
    money(amount),
    method,
    recordedBy ? `recorded by ${recordedBy}` : null,
    receiptNumber ? `receipt ${receiptNumber}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const heading = kind === "updated" ? "Dues updated" : "Dues received";
  return {
    amount,
    period,
    periodLabel: period ? periodLabel(period) : "",
    method,
    recordedBy,
    receiptNumber,
    title: period ? `${heading} · ${periodLabel(period)}` : heading,
    detail,
  };
}

/**
 * Build the push notice for a recorded dues payment, or null when nothing is
 * sent.
 *
 * Only the member's linked login receives it: that link is the one place the
 * app decides who an account is, and the contact address on the record may
 * belong to someone else. Waived, soft-deleted and zero-value payments send
 * nothing, and every figure quoted comes from the payment record rather than
 * from the caller.
 */
export function duesPaymentNotice(
  member: MemberRecord,
  payment: RecordedDuesPayment,
  receiptNumber: string | null,
  kind: DuesPaymentNoticeKind = "recorded",
): DuesPaymentNotice | null {
  if (member.deletedAt) return null;
  const summary = duesPaymentSummary(payment, receiptNumber, kind);
  if (!summary) return null;

  const address = member.accountLinkedEmail?.trim().toLowerCase();
  if (!address) return null;

  return {
    address,
    title: summary.title,
    body: summary.detail,
  };
}

/* ------------------------------------------------------------------ */
/* Record readers                                                      */
/* ------------------------------------------------------------------ */

export async function loadMembers(ctx: any): Promise<MemberRecord[]> {
  const rows = await ctx.db
    .query("records")
    .withIndex("by_collection", (q: any) => q.eq("collection", "members"))
    .collect();
  return rows.map((row: { value: unknown }) => row.value as MemberRecord);
}

export async function loadSettings(
  ctx: any,
): Promise<DuesSettingsRecord | null> {
  const row = await ctx.db
    .query("records")
    .withIndex("by_collection_id", (q: any) =>
      q.eq("collection", "settings").eq("id", "main"),
    )
    .first();
  return (row?.value as DuesSettingsRecord) ?? null;
}

export async function loadDuesPayments(
  ctx: any,
): Promise<DuesPaymentRecord[]> {
  const rows = await ctx.db
    .query("records")
    .withIndex("by_collection", (q: any) => q.eq("collection", "dues"))
    .collect();
  return rows.map((row: { value: unknown }) =>
    (row.value ?? {}) as DuesPaymentRecord,
  );
}
