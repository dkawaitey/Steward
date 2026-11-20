/**
 * Tests for the Receipts page sections.
 *
 * Deleting a transaction deletes its receipt, so a receipt that used to sit in
 * the ledger must land in the Deleted section (not vanish), while a cancelled
 * receipt must land in the Cancelled section — the page's three lists are what
 * make those records findable again.
 *
 * Run with: bun test src/lib/__tests__/receipt-sections.test.ts
 */

import { describe, expect, it } from "bun:test";
import {
  matchesReceiptFilters,
  partitionReceipts,
  receiptSection,
  type ReceiptLike,
} from "../receipt-sections";

function receipt(overrides: Partial<ReceiptLike> = {}): ReceiptLike {
  return {
    number: "RCP-0001",
    particulars: "Offering — Sunday service",
    reference: "INC-0001",
    verificationCode: "3K9QZ7VX2M",
    type: "Income",
    status: "Valid",
    createdAt: 1,
    deletedAt: null,
    ...overrides,
  };
}

describe("receiptSection", () => {
  it("classifies a live receipt as active", () => {
    expect(receiptSection(receipt())).toBe("active");
  });

  it("classifies a cancelled receipt as cancelled", () => {
    expect(receiptSection(receipt({ status: "Cancelled" }))).toBe("cancelled");
  });

  it("classifies a soft-deleted receipt as deleted", () => {
    expect(receiptSection(receipt({ deletedAt: 123 }))).toBe("deleted");
  });

  it("treats deletion as final — a deleted cancelled receipt is deleted", () => {
    expect(receiptSection(receipt({ status: "Cancelled", deletedAt: 123 }))).toBe(
      "deleted",
    );
  });
});

describe("matchesReceiptFilters", () => {
  it("matches the type filter", () => {
    expect(matchesReceiptFilters(receipt(), { type: "Income" })).toBe(true);
    expect(matchesReceiptFilters(receipt(), { type: "Expense" })).toBe(false);
  });

  it("searches number, particulars, reference and code, case-insensitively", () => {
    expect(matchesReceiptFilters(receipt(), { query: "rcp-0001" })).toBe(true);
    expect(matchesReceiptFilters(receipt(), { query: "sunday" })).toBe(true);
    expect(matchesReceiptFilters(receipt(), { query: "inc-0001" })).toBe(true);
    expect(matchesReceiptFilters(receipt(), { query: "3k9qz7vx2m" })).toBe(true);
    expect(matchesReceiptFilters(receipt(), { query: "nothing" })).toBe(false);
  });
});

describe("partitionReceipts", () => {
  const receipts: ReceiptLike[] = [
    receipt({ number: "RCP-0001", createdAt: 1 }),
    receipt({ number: "RCP-0002", createdAt: 2 }),
    receipt({ number: "RCP-0003", status: "Cancelled", createdAt: 3 }),
    receipt({ number: "RCP-0004", deletedAt: 500, createdAt: 4 }),
    receipt({ number: "RCP-0005", deletedAt: 900, createdAt: 5 }),
  ];

  it("puts every receipt in exactly one section", () => {
    const sections = partitionReceipts(receipts);
    expect(sections.active.map((r) => r.number)).toEqual(["RCP-0002", "RCP-0001"]);
    expect(sections.cancelled.map((r) => r.number)).toEqual(["RCP-0003"]);
    expect(sections.deleted.map((r) => r.number)).toEqual(["RCP-0005", "RCP-0004"]);
  });

  it("sorts deleted receipts by when they were deleted, newest first", () => {
    const sections = partitionReceipts([
      receipt({ number: "A", deletedAt: 100 }),
      receipt({ number: "B", deletedAt: 300 }),
      receipt({ number: "C", deletedAt: 200 }),
    ]);
    expect(sections.deleted.map((r) => r.number)).toEqual(["B", "C", "A"]);
  });

  it("applies filters to every section", () => {
    const sections = partitionReceipts(
      [
        receipt({ number: "RCP-0001", type: "Income" }),
        receipt({ number: "RCP-0002", type: "Expense", status: "Cancelled" }),
        receipt({ number: "RCP-0003", type: "Expense", deletedAt: 1 }),
      ],
      { type: "Expense" },
    );
    expect(sections.active).toEqual([]);
    expect(sections.cancelled.map((r) => r.number)).toEqual(["RCP-0002"]);
    expect(sections.deleted.map((r) => r.number)).toEqual(["RCP-0003"]);
  });

  it("moves a receipt between sections as its state changes", () => {
    const active = receipt({ number: "RCP-0009" });
    expect(partitionReceipts([active]).active).toHaveLength(1);

    const cancelled: ReceiptLike = { ...active, status: "Cancelled" };
    expect(partitionReceipts([cancelled]).cancelled).toHaveLength(1);

    const deleted: ReceiptLike = { ...active, deletedAt: 42 };
    expect(partitionReceipts([deleted]).deleted).toHaveLength(1);
  });

  it("never returns the same receipt in two sections", () => {
    const sections = partitionReceipts(receipts);
    const all = [...sections.active, ...sections.cancelled, ...sections.deleted];
    expect(all).toHaveLength(receipts.length);
    expect(new Set(all.map((r) => r.number)).size).toBe(receipts.length);
  });
});
