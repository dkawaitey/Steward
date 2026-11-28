/**
 * Which class a dues reminder is for, and who in it still owes.
 *
 * Reminders used to be built from every owing row on the page, so an
 * Administrator sitting on "All classes" could send a "Millison Class"
 * reminder that listed members of other classes. The rules live here rather
 * than inline in the page so they can be unit-tested, and the server applies
 * the same class check again in `convex/push.ts` — a tampered request can
 * never reach another class.
 */

import type { DuesRow } from "./dues";

/**
 * The one class reminders may go to, or null when nothing may be sent.
 *
 * - Org-level roles see every class, so they name one explicitly. "All
 *   classes" is not a sendable scope.
 * - A Class Leader is pinned to their own class, whatever the page filter or
 *   URL says.
 */
export function reminderClassFor({
  isOrgRole,
  classFilter,
  classScope,
}: {
  isOrgRole: boolean;
  classFilter: string;
  classScope: string | null;
}): string | null {
  if (isOrgRole) {
    return classFilter && classFilter !== "all" ? classFilter : null;
  }
  return classScope || null;
}

/**
 * Owing rows in the reminder class, and only that class.
 *
 * `rows` may hold every class for an Administrator, so the member's class is
 * checked here explicitly in addition to the status: paid, waived, not-yet-
 * billed and inactive members never appear.
 */
export function owingForReminder(
  rows: readonly DuesRow[],
  className: string | null,
): DuesRow[] {
  if (!className) return [];
  return rows.filter(
    (row) =>
      row.member.className === className &&
      (row.status === "Owing" || row.status === "Partially Paid") &&
      row.balance > 0,
  );
}
