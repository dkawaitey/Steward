/**
 * Server-side reminder scoping.
 *
 * The client picks who to show, but `push.triggerDuesReminder` recomputes the
 * recipients from the records. These tests pin that recomputation: only the
 * named class, only members the sender listed, and nobody who has paid, been
 * excused, is inactive, deleted or not billed yet — no matter what the request
 * claims.
 *
 * Run with: bun test src/convex/__tests__/reminderScope.test.ts
 */

import { describe, expect, it } from "bun:test";
import {
  owingInClass,
  type DuesPaymentRecord,
  type MemberRecord,
} from "../duesCore";

const period = "2026-03";
/** GHS 10.00, in pesewas. */
const DUE = 1000;

function member(
  overrides: Partial<MemberRecord> & { id: string },
): MemberRecord {
  return {
    name: `Member ${overrides.id}`,
    className: "Millison",
    membershipStatus: "active",
    ...overrides,
  };
}

function payment(
  memberId: string,
  amountPaid: number,
  overrides: Partial<DuesPaymentRecord> = {},
): DuesPaymentRecord {
  return { memberId, period, amountPaid, ...overrides };
}

const ids = (...values: string[]) => new Set(values);

describe("owingInClass", () => {
  it("never reaches a member of another class, even when listed", () => {
    const members = [
      member({ id: "millison-1" }),
      member({ id: "reuben-1", name: "Patience Botchway", className: "Reuben" }),
    ];
    const owing = owingInClass(
      members,
      [],
      period,
      DUE,
      ids("millison-1", "reuben-1"),
      "Millison",
    );
    expect([...owing.keys()]).toEqual(["millison-1"]);
  });

  it("only contacts members the sender listed", () => {
    const members = [member({ id: "listed" }), member({ id: "not-listed" })];
    const owing = owingInClass(members, [], period, DUE, ids("listed"), "Millison");
    expect([...owing.keys()]).toEqual(["listed"]);
  });

  it("skips a member who has paid in full, and reports a partial balance", () => {
    const members = [member({ id: "paid" }), member({ id: "partial" })];
    const owing = owingInClass(
      members,
      [payment("paid", DUE), payment("partial", 400)],
      period,
      DUE,
      ids("paid", "partial"),
      "Millison",
    );
    expect(owing.get("partial")?.paid).toBe(400);
    expect(owing.has("paid")).toBe(false);
  });

  it("skips waived, inactive, deleted and not-yet-billed members", () => {
    const members = [
      member({ id: "waived" }),
      member({ id: "inactive", membershipStatus: "inactive" }),
      member({ id: "deleted", deletedAt: 1 }),
      member({ id: "late", duesStartPeriod: "2026-06" }),
      member({ id: "due" }),
    ];
    const owing = owingInClass(
      members,
      [payment("waived", 0, { waived: true })],
      period,
      DUE,
      ids("waived", "inactive", "deleted", "late", "due"),
      "Millison",
    );
    expect([...owing.keys()]).toEqual(["due"]);
  });

  it("ignores payments from other periods and soft-deleted payments", () => {
    const members = [member({ id: "m1" }), member({ id: "m2" })];
    const owing = owingInClass(
      members,
      [
        payment("m1", DUE, { period: "2026-02" }),
        payment("m2", DUE, { deletedAt: 1 }),
      ],
      period,
      DUE,
      ids("m1", "m2"),
      "Millison",
    );
    expect([...owing.keys()]).toEqual(["m1", "m2"]);
  });

  it("asks nobody when no dues amount is configured", () => {
    const members = [member({ id: "m1" })];
    expect(
      owingInClass(members, [], period, 0, ids("m1"), "Millison").size,
    ).toBe(0);
  });
});
