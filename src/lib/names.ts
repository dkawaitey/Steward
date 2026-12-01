/**
 * The first name Steward shows for a person.
 *
 * The dashboard greets a linked member by the first word of their profile name
 * ("Welcome back, Kofi."), and every notice, delivery log and audit entry names
 * people the same way — so a recorded payment reads "recorded by Kofi", never
 * "recorded by kofi@example.com".
 */
export function firstName(name?: string | null): string | null {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  return first || null;
}

/**
 * The name Steward keeps on official papers — receipts, submission stamps and
 * the ledger's "recorded by" line. Those stay in full; only notifications,
 * dues notices, delivery logs and the audit log's User column shorten it.
 */
export function officialName(
  person: { name?: string | null; fullName?: string | null },
  fallback = "Staff",
): string {
  return person.fullName?.trim() || person.name?.trim() || fallback;
}
