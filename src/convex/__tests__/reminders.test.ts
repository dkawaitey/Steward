/**
 * Scheduled reminder logic.
 *
 * The automatic weekly run has no human in the loop, so the rules that decide
 * who gets chased are pinned here: nobody who has already paid, nobody excused,
 * nobody inactive, and nobody at all when the ministry hasn't set a dues
 * amount yet.
 */

import { describe, expect, it } from "bun:test";
import {
  computeOwing,
  currentPeriod,
  deliverableEmail,
  duesAmountForPeriod,
  memberByEmail,
  periodLabel,
  utcDayKey,
  type DuesPaymentRecord,
  type MemberRecord,
} from "../duesCore";

/** GHS 10.00, in pesewas. */
const DUE = 1000;
const period = "2026-08";

function member(overrides: Partial<MemberRecord> & { id: string }): MemberRecord {
  return {
    name: `Member ${overrides.id}`,
    membershipStatus: "active",
    ...overrides,
  };
}

describe("deliverableEmail", () => {
  it("keeps real addresses", () => {
    expect(deliverableEmail("member@gmail.com")).toBe("member@gmail.com");
    expect(deliverableEmail("  leader@ministry.org  ")).toBe("leader@ministry.org");
  });

  it("drops the placeholder addresses the Shepherd import creates", () => {
    // Mailing these only bounces and burns Brevo quota, while making the
    // pipeline believe the recipient was reached.
    expect(deliverableEmail("ad-1607-2026-008@shepherd.local")).toBeNull();
    expect(deliverableEmail("nobody@example.invalid")).toBeNull();
    expect(deliverableEmail("test@test.test")).toBeNull();
  });

  it("drops malformed or empty values", () => {
    expect(deliverableEmail("")).toBeNull();
    expect(deliverableEmail(null)).toBeNull();
    expect(deliverableEmail("not-an-address")).toBeNull();
    expect(deliverableEmail("@gmail.com")).toBeNull();
    expect(deliverableEmail("member@")).toBeNull();
    expect(deliverableEmail("two words@gmail.com")).toBeNull();
    expect(deliverableEmail("member@gmail")).toBeNull();
  });
});

describe("currentPeriod", () => {
  it("uses the UTC calendar — Ghana runs on GMT all year", () => {
    expect(currentPeriod(Date.UTC(2026, 8, 20, 7, 0))).toBe("2026-09");
    expect(currentPeriod(Date.UTC(2026, 0, 1, 0, 30))).toBe("2026-01");
  });

  it("pads single-digit months", () => {
    expect(currentPeriod(Date.UTC(2026, 2, 1))).toBe("2026-03");
  });
});

describe("periodLabel", () => {
  it("renders the month and year", () => {
    expect(periodLabel("2026-03")).toBe("March 2026");
  });

  it("falls back to the raw key when it cannot be parsed", () => {
    expect(periodLabel("nonsense")).toBe("nonsense");
  });
});

describe("utcDayKey", () => {
  it("collapses a timestamp to a UTC day", () => {
    expect(utcDayKey(Date.UTC(2026, 8, 20, 23, 59))).toBe("2026-09-20");
    expect(utcDayKey(Date.UTC(2026, 8, 21, 0, 1))).toBe("2026-09-21");
  });
});

describe("duesAmountForPeriod", () => {
  const settings = {
    monthlyDues: 2000,
    duesHistory: [
      { previousAmount: 1000, newAmount: 2000, effectiveFrom: "2026-05" },
    ],
  };

  it("applies a change from its effective period onwards", () => {
    expect(duesAmountForPeriod(settings, "2026-05")).toBe(2000);
    expect(duesAmountForPeriod(settings, "2026-09")).toBe(2000);
  });

  it("keeps the pre-change amount for earlier periods", () => {
    expect(duesAmountForPeriod(settings, "2026-04")).toBe(1000);
    expect(duesAmountForPeriod(settings, "2025-12")).toBe(1000);
  });

  it("falls back to the configured amount when there is no history", () => {
    expect(duesAmountForPeriod({ monthlyDues: 500 }, "2026-09")).toBe(500);
  });

  it("treats missing settings as no dues configured", () => {
    expect(duesAmountForPeriod(null, "2026-09")).toBe(0);
    expect(duesAmountForPeriod({}, "2026-09")).toBe(0);
  });
});

describe("computeOwing", () => {
  it("asks nobody for dues when no amount is configured", () => {
    const members = [member({ id: "m1", email: "ama@example.org" })];
    expect(computeOwing(members, [], period, 0)).toEqual([]);
  });

  it("lists an active member with no payments and the full balance", () => {
    const members = [member({ id: "m1", name: "Ama" })];
    const owing = computeOwing(members, [], period, DUE);
    expect(owing).toHaveLength(1);
    expect(owing[0]).toMatchObject({
      id: "m1",
      name: "Ama",
      paid: 0,
      outstanding: DUE,
    });
  });

  it("sums partial payments and reports the outstanding balance", () => {
    const members = [member({ id: "m1" })];
    const payments: DuesPaymentRecord[] = [
      { memberId: "m1", period, amountPaid: 400 },
      { memberId: "m1", period, amountPaid: 100 },
    ];
    expect(computeOwing(members, payments, period, DUE)[0]).toMatchObject({
      paid: 500,
      outstanding: 500,
    });
  });

  it("never chases a member who has paid in full", () => {
    const members = [member({ id: "m1" })];
    const payments: DuesPaymentRecord[] = [
      { memberId: "m1", period, amountPaid: DUE },
    ];
    expect(computeOwing(members, payments, period, DUE)).toEqual([]);
  });

  it("never chases a member who overpaid", () => {
    const members = [member({ id: "m1" })];
    const payments: DuesPaymentRecord[] = [
      { memberId: "m1", period, amountPaid: DUE + 500 },
    ];
    expect(computeOwing(members, payments, period, DUE)).toEqual([]);
  });

  it("ignores payments recorded for another period", () => {
    const members = [member({ id: "m1" })];
    const payments: DuesPaymentRecord[] = [
      { memberId: "m1", period: "2026-07", amountPaid: DUE },
    ];
    expect(computeOwing(members, payments, period, DUE)).toHaveLength(1);
  });

  it("ignores soft-deleted payments", () => {
    const members = [member({ id: "m1" })];
    const payments: DuesPaymentRecord[] = [
      { memberId: "m1", period, amountPaid: DUE, deletedAt: 1 },
    ];
    expect(computeOwing(members, payments, period, DUE)).toHaveLength(1);
  });

  it("skips members sitting in the recycle bin", () => {
    const members = [member({ id: "m1", deletedAt: 1 })];
    expect(computeOwing(members, [], period, DUE)).toEqual([]);
  });

  it("skips members excused (waived) for the period", () => {
    const members = [member({ id: "m1" })];
    const payments: DuesPaymentRecord[] = [
      { memberId: "m1", period, amountPaid: 0, waived: true },
    ];
    expect(computeOwing(members, payments, period, DUE)).toEqual([]);
  });

  it("skips members who are not active and records without an id", () => {
    const members: MemberRecord[] = [
      member({ id: "m1", membershipStatus: "inactive" }),
      member({ id: "m2", membershipStatus: "transferred" }),
      { name: "No id" },
    ];
    expect(computeOwing(members, [], period, DUE)).toEqual([]);
  });

  it("carries the contact details a reminder needs", () => {
    const members = [
      member({
        id: "m1",
        email: "ama@example.org",
        phone: "0244123456",
        className: "Reuben",
      }),
    ];
    expect(computeOwing(members, [], period, DUE)[0]).toMatchObject({
      email: "ama@example.org",
      phone: "0244123456",
      className: "Reuben",
    });
  });

  it("omits contact fields the record does not have", () => {
    const owing = computeOwing([member({ id: "m1" })], [], period, DUE);
    expect("email" in owing[0]).toBe(false);
    expect("phone" in owing[0]).toBe(false);
  });
});

describe("memberByEmail", () => {
  const linked = member({
    id: "m1",
    accountLinkedEmail: "leader@example.org",
    email: "personal@example.org",
  });
  const plain = member({ id: "m2", email: "member@example.org" });

  it("prefers the linked account email", () => {
    expect(memberByEmail([linked, plain], "leader@example.org")?.id).toBe("m1");
  });

  it("falls back to the member's own email", () => {
    expect(memberByEmail([linked, plain], "member@example.org")?.id).toBe("m2");
  });

  it("ignores case and surrounding whitespace", () => {
    expect(memberByEmail([plain], "  MEMBER@example.org ")?.id).toBe("m2");
  });

  it("returns null when nothing matches", () => {
    expect(memberByEmail([plain], "nobody@example.org")).toBeNull();
    expect(memberByEmail([plain], "")).toBeNull();
    expect(memberByEmail([plain], null)).toBeNull();
  });
});
