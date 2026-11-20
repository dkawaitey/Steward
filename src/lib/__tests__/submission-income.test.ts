/**
 * Regression tests for the "is this accepted submission already in income?"
 * rule that decides whether the ledger is charged for a class collection.
 *
 * An accepted submission must raise income exactly once — never twice (the
 * repair action would double-count the collection) and never zero times (the
 * balance would ignore money the class already handed over).
 *
 * Run with: bun test src/lib/__tests__/submission-income.test.ts
 */

import { describe, expect, it } from "bun:test";
import {
  submissionIncomeCounterparty,
  submissionIncomeRecorded,
} from "../submission-income";

const submission = {
  id: "sub-millison-sep",
  className: "Millison",
  period: "2026-09",
};

type Receipt = Parameters<typeof submissionIncomeRecorded>[1][number];
type Transaction = Parameters<typeof submissionIncomeRecorded>[2][number];

function receipt(overrides: Partial<Receipt> = {}): Receipt {
  return { submissionId: submission.id, deletedAt: null, ...overrides };
}

function income(counterparty: string, overrides: Partial<Transaction> = {}): Transaction {
  return {
    type: "income",
    category: "Class Collections",
    counterparty,
    deletedAt: null,
    ...overrides,
  };
}

describe("submissionIncomeRecorded", () => {
  it("is false for an accepted submission that never reached the ledger", () => {
    expect(submissionIncomeRecorded(submission, [], [])).toBe(false);
  });

  it("recognises the collection through its Class Submission receipt", () => {
    expect(submissionIncomeRecorded(submission, [receipt()], [])).toBe(true);
  });

  it("ignores a receipt for a different submission", () => {
    expect(
      submissionIncomeRecorded(
        submission,
        [receipt({ submissionId: "some-other-submission" })],
        [],
      ),
    ).toBe(false);
  });

  it("ignores a receipt that was moved to the recycle bin", () => {
    expect(
      submissionIncomeRecorded(submission, [receipt({ deletedAt: 1 })], []),
    ).toBe(false);
  });

  it("recognises the collection from the income row alone (no receipt issued)", () => {
    const counterparty = submissionIncomeCounterparty(submission);
    expect(submissionIncomeRecorded(submission, [], [income(counterparty)])).toBe(
      true,
    );
  });

  it("does not match another class or period", () => {
    const other = submissionIncomeCounterparty({
      className: "Reuben",
      period: "2026-09",
    });
    const otherPeriod = submissionIncomeCounterparty({
      className: "Millison",
      period: "2026-08",
    });
    expect(
      submissionIncomeRecorded(submission, [], [income(other), income(otherPeriod)]),
    ).toBe(false);
  });

  it("does not count an expense or a deleted row as income", () => {
    const counterparty = submissionIncomeCounterparty(submission);
    expect(
      submissionIncomeRecorded(
        submission,
        [],
        [
          income(counterparty, { type: "expense", category: "Events" }),
          income(counterparty, { deletedAt: 12 }),
        ],
      ),
    ).toBe(false);
  });

  it("names the class and the period on the income row", () => {
    const counterparty = submissionIncomeCounterparty(submission);
    expect(counterparty).toContain("Millison Class");
    expect(counterparty).toContain("2026");
  });
});
