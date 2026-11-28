/**
 * Dues reminder scoping.
 *
 * An Administrator reported a "Millison Class" reminder that listed a member
 * of another class: the page built the list from every owing row while the
 * dialog was labelled with one class. These tests pin the rule — a reminder is
 * for exactly one class, a Class Leader can only ever send for their own, and
 * an Administrator must switch the page to a class before anything is sent.
 *
 * Run with: bun test src/lib/__tests__/dues-reminders.test.ts
 */

import { describe, expect, it } from "bun:test";
import type { AppSettings, DuesPayment, Member } from "../db";
import { memberDuesRows } from "../dues";
import { owingForReminder, reminderClassFor } from "../dues-reminders";

const period = "2026-03";

const settings = {
  monthlyDues: 1000,
  duesHistory: [],
} as unknown as AppSettings;

function member(overrides: Partial<Member> & { id: string }): Member {
  return {
    name: `Member ${overrides.id}`,
    memberId: `MI-${overrides.id}`,
    className: "Millison",
    membershipStatus: "active",
    duesStartPeriod: null,
    deletedAt: null,
    ...overrides,
  } as unknown as Member;
}

function payment(
  memberId: string,
  amountPaid: number,
  overrides: Partial<DuesPayment> = {},
): DuesPayment {
  return {
    id: `p-${memberId}-${amountPaid}`,
    memberId,
    period,
    amountPaid,
    waived: false,
    deletedAt: null,
    ...overrides,
  } as unknown as DuesPayment;
}

/** Rows as the page computes them — for an org role, every class. */
function allClassRows(members: Member[], payments: DuesPayment[] = []) {
  return memberDuesRows(members, payments, period, settings);
}

describe("reminderClassFor", () => {
  it("sends nothing for an org role sitting on All classes", () => {
    expect(
      reminderClassFor({ isOrgRole: true, classFilter: "all", classScope: null }),
    ).toBeNull();
  });

  it("uses the class an org role switched the page to", () => {
    expect(
      reminderClassFor({
        isOrgRole: true,
        classFilter: "Millison",
        classScope: null,
      }),
    ).toBe("Millison");
  });

  it("pins a Class Leader to their own class even if the filter says otherwise", () => {
    expect(
      reminderClassFor({
        isOrgRole: false,
        classFilter: "Reuben",
        classScope: "Millison",
      }),
    ).toBe("Millison");
  });

  it("sends nothing for a Class Leader with no class assigned", () => {
    expect(
      reminderClassFor({
        isOrgRole: false,
        classFilter: "all",
        classScope: null,
      }),
    ).toBeNull();
  });

  it("treats an empty filter as no class", () => {
    expect(
      reminderClassFor({ isOrgRole: true, classFilter: "", classScope: null }),
    ).toBeNull();
  });
});

describe("owingForReminder", () => {
  it("drops members of every other class", () => {
    const rows = allClassRows([
      member({ id: "millison-1", className: "Millison" }),
      member({ id: "reuben-1", className: "Reuben", name: "Patience Botchway" }),
    ]);
    const owing = owingForReminder(rows, "Millison");
    expect(owing.map((r) => r.member.id)).toEqual(["millison-1"]);
  });

  it("sends nothing at all when no class is chosen", () => {
    const rows = allClassRows([member({ id: "millison-1" })]);
    expect(owingForReminder(rows, null)).toEqual([]);
  });

  it("keeps partial payers and drops members who have paid in full", () => {
    const members = [
      member({ id: "partial" }),
      member({ id: "paid" }),
      member({ id: "unpaid" }),
    ];
    const rows = allClassRows(members, [
      payment("partial", 400),
      payment("paid", 1000),
    ]);
    const owing = owingForReminder(rows, "Millison");
    expect(owing.map((r) => r.member.id)).toEqual(["partial", "unpaid"]);
  });

  it("drops waived, inactive and not-yet-billed members", () => {
    const members = [
      member({ id: "waived" }),
      member({ id: "inactive", membershipStatus: "inactive" }),
      member({ id: "late", duesStartPeriod: "2026-06" }),
      member({ id: "due" }),
    ];
    const rows = allClassRows(members, [payment("waived", 0, { waived: true })]);
    const owing = owingForReminder(rows, "Millison");
    expect(owing.map((r) => r.member.id)).toEqual(["due"]);
  });

  it("drops members sitting in the recycle bin", () => {
    const rows = allClassRows([
      member({ id: "deleted", deletedAt: 1 }),
      member({ id: "live" }),
    ]);
    const owing = owingForReminder(rows, "Millison");
    expect(owing.map((r) => r.member.id)).toEqual(["live"]);
  });
});
