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
