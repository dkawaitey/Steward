/**
 * Is an accepted class submission already in the treasury ledger?
 *
 * Accepting a submission posts the collection as "Class Collections" income, so
 * every accepted submission should raise the running balance exactly once. This
 * module holds the matching rule on its own (pure, no stores and no Convex
 * client) so the rule can be unit-tested and reused by the page that offers to
 * repair an older submission.
 *
 * Two shapes count as recorded:
 *   1. an official Class Submission receipt carrying `submissionId` (the normal
 *      path, receipt issued), or
 *   2. any live "Class Collections" income row whose counterparty names the
 *      class and period (the path taken when the reviewer declined a receipt).
 */

import { periodLabel } from "./dues";

/** The part of a submission the ledger match needs. */
export interface SubmissionIncomeRef {
  id: string;
  className: string;
  period: string;
  /** Set when this submission tops up an earlier accepted collection. */
  supplementOf?: string | null;
}

type ReceiptLike = {
  submissionId?: string | null;
  deletedAt: number | null;
};

type TransactionLike = {
  type: string;
  category: string;
  counterparty: string;
  deletedAt: number | null;
};

/** Counterparty the acceptance path writes for a class collection. */
export function submissionIncomeCounterparty(
  submission: Pick<SubmissionIncomeRef, "className" | "period"> &
    Partial<Pick<SubmissionIncomeRef, "id" | "supplementOf">>,
): string {
  const base = `${submission.className} Class · ${periodLabel(submission.period)}`;
  // A supplement shares the class and period of the collection it tops up, so
  // the ledger row needs its own tag — otherwise the "already recorded" check
  // matches the original's income row and the supplement looks posted.
  return submission.supplementOf && submission.id
    ? `${base} · supplement ${submission.id.slice(0, 6)}`
    : base;
}

export function submissionIncomeRecorded(
  submission: SubmissionIncomeRef,
  receipts: readonly ReceiptLike[],
  transactions: readonly TransactionLike[],
): boolean {
  const linkedReceipt = receipts.some(
    (r) => r.submissionId === submission.id && r.deletedAt === null,
  );
  if (linkedReceipt) return true;

  const counterparty = submissionIncomeCounterparty(submission);
  return transactions.some(
    (t) =>
      t.deletedAt === null &&
      t.type === "income" &&
      t.category === "Class Collections" &&
      t.counterparty === counterparty,
  );
}
