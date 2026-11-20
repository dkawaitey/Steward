/**
 * Match a free-text "recorded by" name against the signed-in user's identity
 * (name or email). Used for "my records" views. Names are typed loosely in
 * practice ("E. Mensah" vs "Emmanuel Mensah"), so we accept either as a
 * substring of the other as long as the strings are long enough to be
 * meaningful.
 */
export function matchesIdentity(recordedBy: string, identity: string): boolean {
  if (!identity) return false;
  const a = recordedBy.trim().toLowerCase();
  const b = identity.trim().toLowerCase();
  if (!a || !b) return false;
  return a === b || (a.length > 2 && (a.includes(b) || b.includes(a)));
}
