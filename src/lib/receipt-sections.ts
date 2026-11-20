/**
 * Receipt grouping helpers.
 *
 * The Receipts page is one module with three separate sections — the live
 * ledger, cancelled receipts, and deleted receipts (the recycle view for
 * receipts). The classification is pure and lives here, away from React, so it
 * can be unit-tested and reused without pulling in the Convex-backed stores.
 */

export type ReceiptSection = "active" | "cancelled" | "deleted";

/**
 * The minimum shape grouping needs. A full `Receipt` is assignable to this, so
 * the page can pass its records straight in.
 */
export interface ReceiptLike {
  number: string;
  particulars: string;
  reference: string;
  verificationCode: string;
  type: string;
  status: string;
  createdAt: number;
  deletedAt: number | null;
}

export interface ReceiptFilters {
  /** Free-text search over number, particulars, reference and code. */
  query?: string;
  /** Receipt type filter, or "all". */
  type?: string;
}

/**
 * Which section a receipt belongs to. Deletion wins over cancellation: once a
 * receipt is removed (on its own or because its transaction was deleted) it is
 * a deleted receipt, whatever its status was before.
 */
export function receiptSection(receipt: ReceiptLike): ReceiptSection {
  if (receipt.deletedAt !== null) return "deleted";
  return receipt.status === "Cancelled" ? "cancelled" : "active";
}

/** Whether a receipt matches the page's search and type filters. */
export function matchesReceiptFilters(
  receipt: ReceiptLike,
  { query = "", type = "all" }: ReceiptFilters,
): boolean {
  if (type !== "all" && receipt.type !== type) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return `${receipt.number} ${receipt.particulars} ${receipt.reference} ${receipt.verificationCode}`
    .toLowerCase()
    .includes(q);
}

export interface ReceiptSections<T extends ReceiptLike> {
  active: T[];
  cancelled: T[];
  deleted: T[];
}

/**
 * Split receipts into the three sections, newest first in each, with the
 * search/type filters applied to every section.
 */
export function partitionReceipts<T extends ReceiptLike>(
  receipts: readonly T[],
  filters: ReceiptFilters = {},
): ReceiptSections<T> {
  const sections: ReceiptSections<T> = { active: [], cancelled: [], deleted: [] };
  for (const receipt of receipts) {
    if (!matchesReceiptFilters(receipt, filters)) continue;
    sections[receiptSection(receipt)].push(receipt);
  }
  sections.active.sort((a, b) => b.createdAt - a.createdAt);
  sections.cancelled.sort((a, b) => b.createdAt - a.createdAt);
  sections.deleted.sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
  return sections;
}
