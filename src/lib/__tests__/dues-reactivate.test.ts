/**
 * Coming back from automatic dormancy takes three consecutive recorded periods.
 * These pin the count, the streak, and who stays out because someone decided so
 * by hand.
 */

import { describe, expect, it } from "bun:test";

import {
  consecutiveRecordedPeriods,
  REACTIVATION_PAY_COUNT,
  reactivatesOnPayment,
} from "../dues";

const ID = "mem-1";

interface TestMember {
  id: string;
  duesStartPeriod: string | null;
  membershipStatus: "active" | "inactive";
  membershipStatusManual: boolean;
  deletedAt: number | null;
}

interface TestPayment {
  memberId: string;
  period: string;
  deletedAt: number | null;
}

function member(overrides: Partial<TestMember> = {}): TestMember {
  return {
    id: ID,
    duesStartPeriod: null,
    membershipStatus: "inactive",
    membershipStatusManual: false,
    deletedAt: null,
    ...overrides,
  };
}

function payment(period: string, overrides: Partial<TestPayment> = {}): TestPayment {
  return { memberId: ID, period, deletedAt: null, ...overrides };
}

describe("reactivatesOnPayment", () => {
  it("waits for the third consecutive recorded period", () => {
    const two = [payment("2026-01"), payment("2026-02")];
    expect(reactivatesOnPayment(member(), two, "2026-02")).toBe(false);

    const three = [...two, payment("2026-03")];
    expect(reactivatesOnPayment(member(), three, "2026-03")).toBe(true);
  });

  it("needs the streak to reach back with no gaps", () => {
    const gapped = [payment("2026-01"), payment("2026-03"), payment("2026-04")];
    expect(reactivatesOnPayment(member(), gapped, "2026-04")).toBe(false);
  });

  it("does not count months covered after the period being recorded", () => {
    const payments = [
      payment("2026-01"),
      payment("2026-03"),
      payment("2026-04"),
      payment("2026-05"),
    ];
    expect(reactivatesOnPayment(member(), payments, "2026-01")).toBe(false);
  });

  it("ignores recycled payments when counting", () => {
    const payments = [
      payment("2026-01", { deletedAt: 1_700_000_000_000 }),
      payment("2026-02", { deletedAt: 1_700_000_000_000 }),
      payment("2026-03"),
    ];
    expect(reactivatesOnPayment(member(), payments, "2026-03")).toBe(false);
  });

  it("stops counting at the member's first billed period", () => {
    const payments = [payment("2026-02"), payment("2026-03"), payment("2026-04")];
    expect(
      reactivatesOnPayment(member({ duesStartPeriod: "2026-03" }), payments, "2026-04"),
    ).toBe(false);
  });

  it("leaves a member deactivated by hand inactive", () => {
    const payments = [payment("2026-01"), payment("2026-02"), payment("2026-03")];
    expect(
      reactivatesOnPayment(member({ membershipStatusManual: true }), payments, "2026-03"),
    ).toBe(false);
  });

  it("has nothing to do for a member who is already active", () => {
    const payments = [payment("2026-01"), payment("2026-02"), payment("2026-03")];
    expect(
      reactivatesOnPayment(member({ membershipStatus: "active" }), payments, "2026-03"),
    ).toBe(false);
  });

  it("never revives a member in the recycle bin", () => {
    const payments = [payment("2026-01"), payment("2026-02"), payment("2026-03")];
    expect(
      reactivatesOnPayment(
        member({ deletedAt: 1_700_000_000_000 }),
        payments,
        "2026-03",
      ),
    ).toBe(false);
  });
});

describe("consecutiveRecordedPeriods", () => {
  it("returns the covered months newest first, ignoring other members", () => {
    const payments = [
      payment("2026-02"),
      payment("2026-03"),
      payment("2026-04"),
      payment("2026-04", { memberId: "someone-else" }),
      payment("2026-01"),
      payment("2026-05"),
    ];
    expect(
      consecutiveRecordedPeriods(member(), payments, "2026-04", {
        maxPeriods: REACTIVATION_PAY_COUNT,
      }),
    ).toEqual(["2026-04", "2026-03", "2026-02"]);
  });
});
