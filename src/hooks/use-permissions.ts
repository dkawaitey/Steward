import { useMemo } from "react";
import { useAuth } from "./use-auth";
import { useFirstAdmin, useMembers } from "./use-members";
import { buildPermissions, scopeLabel, type Permissions } from "@/lib/roles";
import type { Member } from "@/lib/db";
import { firstName } from "@/lib/names";

export interface SessionPermissions extends Permissions {
  /** The member record explicitly linked to the signed-in account, if any. */
  linkedMember: Member | null;
  /** Always false — roles are derived only through explicit Admin linking. */
  needsLink: boolean;
  /** The dashboard's short name (first name, then the account, then email). */
  identityName: string;
  /** The full name kept on official papers (receipts, submissions, ledger). */
  identityFullName: string;
  identityEmail: string | null;
  scopeLabel: string;
}

/**
 * The signed-in user's effective permissions.
 *
 * Access is granted only through an explicit Administrator action: the Admin
 * links a login account to a member record (member.accountLinkedEmail), and
 * that member's ministry position and class define the role and scope. There
 * is no automatic matching by email and nothing is inferred from the member
 * directory on its own.
 *
 * One exception: the very first account to log in is the initial
 * Administrator (claimed in Convex, cached locally) — it has full access
 * before any member record exists. Once that account is linked to a member
 * record, the record becomes authoritative, exactly like every other account.
 */
export function usePermissions(): SessionPermissions {
  const { user } = useAuth();
  const members = useMembers();
  const firstAdmin = useFirstAdmin();
  const identityEmail = user?.email ?? null;
  const identityName = (user?.name ?? "").trim();

  const linkedMember = useMemo(() => {
    if (!user) return null;
    const email = identityEmail?.trim().toLowerCase();
    if (!email) return null;
    return (
      members.find((m) => {
        // Older records can arrive without the field, so compare by type — a
        // bare `!== null` check would let `undefined` through to `.trim()`.
        const linked = m.accountLinkedEmail;
        return (
          typeof linked === "string" &&
          linked.trim().toLowerCase() === email
        );
      }) ?? null
    );
  }, [members, user, identityEmail]);

  const isFirstAdmin =
    !linkedMember &&
    identityEmail !== null &&
    firstAdmin !== null &&
    typeof firstAdmin.email === "string" &&
    firstAdmin.email.toLowerCase() === identityEmail.trim().toLowerCase();

  const position = linkedMember
    ? linkedMember.leadershipPosition
    : isFirstAdmin
      ? "Administrator"
      : undefined;
  const className = linkedMember?.className;

  const accountName = (user?.name ?? "").trim();

  const perms = buildPermissions(
    position,
    className,
    linkedMember?.alsoClassLeader ?? false,
  );

  return {
    ...perms,
    linkedMember,
    needsLink: false,
    // The same name the dashboard greets: the first name on the linked member
    // profile, then the first name on the account — an email only when the
    // account has no name at all.
    identityName:
      firstName(linkedMember?.name) ||
      firstName(identityName) ||
      identityEmail ||
      "Staff",
    // Official documents keep the whole name: a linked member's profile name,
    // then the account name, and the email only when there is no name at all.
    identityFullName:
      (linkedMember?.name ?? "").trim() ||
      accountName ||
      identityEmail ||
      "Staff",
    identityEmail,
    scopeLabel: linkedMember
      ? scopeLabel(
          linkedMember.leadershipPosition,
          linkedMember.className,
          linkedMember.alsoClassLeader,
        )
      : isFirstAdmin
        ? "All classes"
        : "No access",
  };
}
