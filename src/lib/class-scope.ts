/**
 * Class scoping for the class-owned surfaces: submissions, dues recording and
 * the receipts a dues payment issues.
 *
 * Each rule mirrors a check the server repeats — `enforceRecordClassScope` and
 * `validateSubmissionTransition` in `convex/authz.ts`, and the dues-receipt path
 * in `convex/data.ts`. The pages use these helpers so the UI never offers an
 * action the server would refuse for another class, and the regression tests
 * pin the rules from both sides.
 */

import type { Member } from "./db";
import type { Permissions } from "./roles";

/** Submission fields the list filters read. */
export interface ScopedSubmission {
  className: string;
  status: string;
  period: string;
  deletedAt: number | null;
  createdAt: number;
}

export interface SubmissionFilters {
  /** A class name, or "all" for every class the caller may see. */
  classFilter?: string;
  statusFilter?: string;
  period?: string;
}

/**
 * Submissions the caller may see, newest first.
 *
 * The class scope is applied whatever the filter says, so a URL filter for
 * another class can only narrow the list to nothing — never widen it.
 */
export function visibleSubmissions<T extends ScopedSubmission>(
  submissions: readonly T[],
  perms: Permissions,
  {
    classFilter = "all",
    statusFilter = "all",
    period = "all",
  }: SubmissionFilters = {},
): T[] {
  // The module gate comes first: a role without the submissions module (a
  // plain Member, an unlinked account) sees nothing even for its own class.
  if (!perms.canView("submissions")) return [];
  return submissions
    .filter(
      (s) =>
        s.deletedAt === null &&
        perms.inScope(s.className) &&
        (classFilter === "all" || s.className === classFilter) &&
        (statusFilter === "all" || s.status === statusFilter) &&
        (period === "all" || s.period === period),
    )
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** Whether the caller may submit (or correct) this submission. */
export function canSubmitSubmission(
  perms: Permissions,
  submission: { className: string },
): boolean {
  return perms.canEdit("submissions") && perms.inScope(submission.className);
}

/**
 * Accepting or rejecting is an org-level decision. A Class Leader may submit
 * their own class's collection but never review it, not even their own.
 */
export function canReviewSubmissions(perms: Permissions): boolean {
  return perms.canApprove("submissions");
}

/** The classes a filter may offer this caller. */
export function classesInScope(
  perms: Permissions,
  classes: readonly string[],
): string[] {
  return classes.filter((className) => perms.inScope(className));
}

/**
 * Whether the caller may record a dues payment for this member.
 *
 * Staff record anyone in their class scope; a plain Member records only their
 * own linked record. The server enforces exactly the same rule, resolving a
 * payment's class from the member rather than from the request.
 */
export function canRecordDuesFor(
  perms: Permissions,
  member: Pick<Member, "id" | "className">,
  selfMemberId: string | null = null,
): boolean {
  if (selfMemberId && member.id === selfMemberId) return true;
  return perms.canEdit("dues") && perms.inScope(member.className);
}
