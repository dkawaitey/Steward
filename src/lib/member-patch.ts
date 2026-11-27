/**
 * Member edit helpers.
 *
 * Kept in their own module (no Convex client, no stores) so the mapping from
 * the member form's field names onto the stored member record is pure, cheap to
 * test, and impossible to bypass by another call site.
 *
 * The Member Directory is the source of truth for ministry positions, so the
 * system role is re-derived from the stored member record every time it changes.
 */

import { CLASS_LEADER_ELIGIBLE_ROLES, roleForPosition } from "./roles";
import type { Member, MemberPatch } from "./db";

/**
 * Apply a form-facing patch to a member record.
 *
 * `position` is the field name the member form uses; the stored record keeps the
 * ministry position in `leadershipPosition`. Translating it here is what makes an
 * edited ministry position take effect — and keeps a stray `position` key from
 * being written onto the record. Switching to a position that cannot hold Class
 * Leader duties clears the dual-role flag so a stale scope can't linger.
 */
export function applyMemberPatch(
  existing: Member,
  patch: MemberPatch,
  now = Date.now(),
): Member {
  const { position, ...rest } = patch;
  const nextRole = position !== undefined ? roleForPosition(position) : null;
  const clearDualRole =
    nextRole !== null &&
    nextRole !== "class-leader" &&
    !CLASS_LEADER_ELIGIBLE_ROLES.includes(nextRole);
  return {
    ...existing,
    ...rest,
    ...(position !== undefined ? { leadershipPosition: position } : {}),
    ...(clearDualRole ? { alsoClassLeader: false } : {}),
    // Choosing a status is a deliberate decision, so the automatic dormancy
    // rule must leave this member alone on its next run.
    ...(patch.membershipStatus !== undefined
      ? { membershipStatusManual: true }
      : {}),
    dirty: true,
    updatedAt: now,
  };
}

/** Human labels for every field the Member Directory form can change. */
const MEMBER_AUDIT_FIELDS: { label: string; read: (m: Member) => string }[] = [
  { label: "Position", read: (m) => m.leadershipPosition || "—" },
  { label: "Class", read: (m) => m.className || "—" },
  { label: "Class Leader duties", read: (m) => (m.alsoClassLeader ? "Yes" : "No") },
  { label: "Status", read: (m) => m.membershipStatus },
  { label: "Name", read: (m) => m.name },
  { label: "Phone", read: (m) => m.phone || "—" },
  { label: "Email", read: (m) => m.email || "—" },
  { label: "Area", read: (m) => m.location || "—" },
  { label: "Date joined", read: (m) => m.membershipDate || "—" },
  {
    label: "Dues billed from",
    read: (m) => m.duesStartPeriod || "Every period",
  },
  {
    label: "Notes",
    read: (m) => (m.notes ? m.notes.replace(/\s+/g, " ").slice(0, 40) : "—"),
  },
];

/** Fields whose change re-derives the member's system role and scope. */
const ROLE_RELEVANT_FIELDS = new Set([
  "Position",
  "Class",
  "Class Leader duties",
  "Status",
]);

/**
 * Readable before/after summary of a member edit for the audit trail — only the
 * fields that actually changed, so the Audit Log shows what was altered rather
 * than an opaque JSON blob. Returns null when nothing changed.
 */
export function describeMemberChanges(
  before: Member,
  after: Member,
): { previous: string; next: string; roleRelevant: boolean } | null {
  const changed: { label: string; from: string; to: string }[] = [];
  for (const field of MEMBER_AUDIT_FIELDS) {
    const from = field.read(before);
    const to = field.read(after);
    if (from !== to) changed.push({ label: field.label, from, to });
  }
  if (changed.length === 0) return null;
  return {
    previous: changed.map((c) => `${c.label}: ${c.from}`).join(" · "),
    next: changed.map((c) => `${c.label}: ${c.to}`).join(" · "),
    roleRelevant: changed.some((c) => ROLE_RELEVANT_FIELDS.has(c.label)),
  };
}
