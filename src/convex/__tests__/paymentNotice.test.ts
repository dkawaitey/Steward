/**
 * Dues-payment notification ("payment recorded") rules.
 *
 * Whoever takes the cash tells the member their payment landed. The notice is
 * built from the records, goes only to the member's own linked login, and is
 * refused across class lines — a Class Leader can never notify another class's
 * member, even by naming their payment id.
 *
 * Run with: bun test src/convex/__tests__/paymentNotice.test.ts
 */

import { describe, expect, it } from "bun:test";
import {
  duesPaymentNotice,
  paymentNoticeInScope,
  type MemberRecord,
  type RecordedDuesPayment,
} from "../duesCore";

const MILLISON = "Millison";
const REUBEN = "Reuben";

function member(overrides: Partial<MemberRecord> = {}): MemberRecord {
  return {
    id: "m1",
    name: "Ama Serwaa",
    className: MILLISON,
    membershipStatus: "active",
    accountLinkedEmail: "ama@example.com",
    // The contact address is a different inbox: it must never be notified.
    email: "family@example.com",
    ...overrides,
  };
}

function payment(
  overrides: Partial<RecordedDuesPayment> = {},
): RecordedDuesPayment {
  return {
    amountPaid: 1000,
    period: "2026-03",
    method: "Mobile Money",
    recordedBy: "Kofi Mensah",
    deletedAt: null,
    ...overrides,
  };
}

describe("duesPaymentNotice", () => {
  it("addresses the member's linked login and quotes the record", () => {
    expect(duesPaymentNotice(member(), payment(), "RCP-0007")).toEqual({
      address: "ama@example.com",
      title: "Dues received · March 2026",
      // The payment record keeps the full name for the receipt, but the
      // notice names the recorder the way the app does: first name only.
      body: "GHS 10.00 · Mobile Money · recorded by Kofi · receipt RCP-0007",
    });
  });

  it("labels a corrected payment as updated", () => {
    expect(
      duesPaymentNotice(member(), payment(), "RCP-0007", "updated"),
    ).toEqual({
      address: "ama@example.com",
      title: "Dues updated · March 2026",
      body: "GHS 10.00 · Mobile Money · recorded by Kofi · receipt RCP-0007",
    });
  });

  it("normalises the linked address", () => {
    expect(
      duesPaymentNotice(
        member({ accountLinkedEmail: "  AMA@Example.COM " }),
        payment(),
        null,
      )?.address,
    ).toBe("ama@example.com");
  });

  it("never falls back to the contact address on the record", () => {
    expect(
      duesPaymentNotice(member({ accountLinkedEmail: null }), payment(), null),
    ).toBeNull();
  });

  it("sends nothing for a member in the recycle bin", () => {
    expect(
      duesPaymentNotice(member({ deletedAt: 1 }), payment(), null),
    ).toBeNull();
  });

  it("sends nothing for waived, deleted or zero-value payments", () => {
    expect(duesPaymentNotice(member(), payment({ waived: true }), null)).toBeNull();
    expect(
      duesPaymentNotice(member(), payment({ deletedAt: 5 }), null),
    ).toBeNull();
    expect(
      duesPaymentNotice(member(), payment({ amountPaid: 0 }), null),
    ).toBeNull();
    expect(
      duesPaymentNotice(member(), payment({ amountPaid: -100 }), null),
    ).toBeNull();
  });

  it("omits the receipt, recorder and period it does not have", () => {
    const notice = duesPaymentNotice(
      member(),
      payment({ period: "", method: "  ", recordedBy: "" }),
      null,
    );
    expect(notice).toEqual({
      address: "ama@example.com",
      title: "Dues received",
      body: "GHS 10.00 · Cash",
    });
  });
});

describe("paymentNoticeInScope", () => {
  it("lets an org-level caller (no class scope) notify any class", () => {
    expect(paymentNoticeInScope(null, member({ className: REUBEN }))).toBe(true);
  });

  it("lets a Class Leader notify their own class", () => {
    expect(paymentNoticeInScope(MILLISON, member({ className: MILLISON }))).toBe(
      true,
    );
  });

  it("refuses another class's member", () => {
    expect(paymentNoticeInScope(MILLISON, member({ className: REUBEN }))).toBe(
      false,
    );
  });

  it("refuses a member with no class", () => {
    expect(
      paymentNoticeInScope(MILLISON, member({ className: undefined })),
    ).toBe(false);
  });
});
