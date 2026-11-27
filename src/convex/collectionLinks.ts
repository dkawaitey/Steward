/**
 * Links between the record types the "clear selected data" tool can erase.
 *
 * A partial wipe is only safe if nothing keeps pointing at a record that no
 * longer exists. A receipt documents a transaction, dues payment or class
 * submission; a dues payment belongs to a member; a supplemental submission
 * tops up another submission and can name the member it covers. Erasing one
 * side of such a link leaves a dangling reference, so the wipe plans the
 * closure first — the same plan feeds the confirmation dialog (exact counts)
 * and the server mutation (what is actually deleted or unlinked), which keeps
 * the warning and the outcome identical.
 *
 * Pure by design (no Convex, no stores) so both the browser and the Convex
 * function can import it.
 */

/** Record types the "clear selected data" tool can erase, in display order. */
export const CLEARABLE_COLLECTIONS = [
  "transactions",
  "receipts",
  "dues",
  "submissions",
  "budgets",
  "members",
] as const;

export type ClearableCollection = (typeof CLEARABLE_COLLECTIONS)[number];

/** A stored row, shaped like the Convex `records` table. */
export interface ClearRow {
  collection: string;
  id: string;
  value: Record<string, unknown>;
}

/**
 * What a record of `collection` does when the record its `field` points at is
 * erased:
 *   - "delete" — the record cannot stand on its own (a receipt for a payment
 *                that no longer exists), so it goes with its target;
 *   - "unlink" — the record is still meaningful without the link (a class
 *                submission whose supplemental member was erased), so only the
 *                field is cleared.
 */
export interface RecordLink {
  collection: ClearableCollection;
  field: string;
  target: ClearableCollection;
  action: "delete" | "unlink";
  /** One line the confirmation dialog can show the Administrator. */
  explanation: string;
}

export const RECORD_LINKS: readonly RecordLink[] = [
  {
    collection: "receipts",
    field: "transactionId",
    target: "transactions",
    action: "delete",
    explanation:
      "Receipts issued for erased transactions are erased with them.",
  },
  {
    collection: "receipts",
    field: "duesPaymentId",
    target: "dues",
    action: "delete",
    explanation:
      "Receipts issued for erased dues payments are erased with them.",
  },
  {
    collection: "receipts",
    field: "submissionId",
    target: "submissions",
    action: "delete",
    explanation:
      "Receipts issued for erased class submissions are erased with them.",
  },
  {
    collection: "dues",
    field: "memberId",
    target: "members",
    action: "delete",
    explanation:
      "Dues payments belong to a member, so they are erased with the member directory.",
  },
  {
    collection: "submissions",
    field: "supplementMemberId",
    target: "members",
    action: "unlink",
    explanation:
      "Class submissions keep their record but lose the erased member's reference.",
  },
  {
    collection: "submissions",
    field: "supplementOf",
    target: "submissions",
    action: "unlink",
    explanation:
      "Supplemental submissions keep their record but lose the link to the erased submission.",
  },
];

export interface ClearPlan {
  /** Rows to erase, grouped by collection (ticked types plus linked records). */
  remove: Record<string, string[]>;
  /** Rows that stay but lose a reference to an erased record. */
  unlink: { collection: string; id: string; field: string }[];
  /** Erasures caused only by a link, with the reason to show the user. */
  linked: { collection: string; count: number; explanation: string }[];
  /** Total rows removed. */
  deleted: number;
}

function keyOf(collection: string, id: string): string {
  return `${collection}\u0000${id}`;
}

/**
 * Work out exactly what a wipe of `selected` would remove and unlink.
 *
 * Selected collections contribute all their rows; then the links close over
 * that set until nothing else points at an erased row. `rows` is every
 * clearable record the caller can see; a link to a row that is not in `rows`
 * (already absent) is ignored.
 */
export function planClear(
  selected: readonly string[],
  rows: readonly ClearRow[],
): ClearPlan {
  const byCollection = new Map<string, ClearRow[]>();
  for (const row of rows) {
    const list = byCollection.get(row.collection);
    if (list) list.push(row);
    else byCollection.set(row.collection, [row]);
  }

  const removed = new Set<string>();
  const remove: Record<string, string[]> = {};
  /** Why a row was swept up by a link, for the warning. */
  const causes = new Map<string, { collection: string; explanation: string }>();

  const erase = (
    collection: string,
    id: string,
    cause?: { collection: string; explanation: string },
  ) => {
    const key = keyOf(collection, id);
    if (removed.has(key)) return;
    removed.add(key);
    (remove[collection] ??= []).push(id);
    if (cause) causes.set(key, cause);
  };

  for (const collection of selected) {
    for (const row of byCollection.get(collection) ?? []) {
      erase(collection, row.id);
    }
  }

  // Close over the links. A deleted row can itself be a link target (a dues
  // payment taken with a member directory also erases the receipts issued for
  // that payment), so keep sweeping until nothing new is found.
  let changed = true;
  while (changed) {
    changed = false;
    for (const link of RECORD_LINKS) {
      for (const row of byCollection.get(link.collection) ?? []) {
        if (removed.has(keyOf(link.collection, row.id))) continue;
        const targetId = row.value[link.field];
        if (typeof targetId !== "string" || !targetId) continue;
        if (!removed.has(keyOf(link.target, targetId))) continue;
        if (link.action === "delete") {
          erase(link.collection, row.id, {
            collection: link.collection,
            explanation: link.explanation,
          });
          changed = true;
        }
      }
    }
  }

  const unlink: ClearPlan["unlink"] = [];
  for (const link of RECORD_LINKS) {
    if (link.action !== "unlink") continue;
    for (const row of byCollection.get(link.collection) ?? []) {
      if (removed.has(keyOf(link.collection, row.id))) continue;
      const targetId = row.value[link.field];
      if (typeof targetId !== "string" || !targetId) continue;
      if (!removed.has(keyOf(link.target, targetId))) continue;
      unlink.push({ collection: link.collection, id: row.id, field: link.field });
    }
  }

  // Group the linked erasures by collection + reason for the dialog.
  const linkedMap = new Map<
    string,
    { collection: string; count: number; explanation: string }
  >();
  for (const cause of causes.values()) {
    const mapKey = `${cause.collection}\u0000${cause.explanation}`;
    const entry = linkedMap.get(mapKey) ?? {
      collection: cause.collection,
      count: 0,
      explanation: cause.explanation,
    };
    entry.count += 1;
    linkedMap.set(mapKey, entry);
  }

  const deleted = Object.values(remove).reduce(
    (total, ids) => total + ids.length,
    0,
  );

  return { remove, unlink, linked: [...linkedMap.values()], deleted };
}
