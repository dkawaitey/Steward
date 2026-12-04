/**
 * The Youth President and the member-level offices, from the client's side.
 *
 * The Youth President runs the ministry like the Administrator, except for the
 * account controls under Admin & Settings: user management, data tools,
 * delivery status and Google Drive uploads. The Error Log stays visible.
 *
 * A Secretary, Organizer or Evangelism Coordinator is an ordinary Member until
 * their record is flagged "also serves as Class Leader" — then they take on the
 * Class Leader's access for their own class.
 *
 * Run with: bun test src/lib/__tests__/new-role-permissions.test.ts
 */

import { describe, expect, it } from "bun:test";
import { buildPermissions, scopeLabel } from "../roles";

const MILLISON = "Millison";
const REUBEN = "Reuben";

describe("Youth President", () => {
  const president = buildPermissions("Youth President", MILLISON);

  it("derives the president role, org-wide and not the Administrator", () => {
    expect(president.role).toBe("youth-president");
    expect(president.isOrgRole).toBe(true);
    expect(president.isAdmin).toBe(false);
    expect(president.canAddMembers()).toBe(true);
    expect(president.inScope(REUBEN)).toBe(true);
    expect(scopeLabel("Youth President", MILLISON)).toBe("All classes");
  });

  it("reaches the ledger, reports and settings", () => {
    for (const module of [
      "members",
      "dues",
      "submissions",
      "dues-settings",
      "treasury",
      "budget",
      "receipts",
      "reports",
      "recycle-bin",
      "settings",
    ] as const) {
      expect(president.canView(module)).toBe(true);
    }
    expect(president.canEdit("settings")).toBe(true);
    expect(president.canEdit("members")).toBe(true);
    expect(president.canDelete("receipts")).toBe(true);
  });

  it("records and submits collections but never reviews them", () => {
    expect(president.canView("submissions")).toBe(true);
    expect(president.canEdit("submissions")).toBe(true);
    expect(president.canApprove("submissions")).toBe(false);
  });

  it("keeps the account controls of Admin & Settings away", () => {
    // User management is the one module the Administrator alone holds.
    expect(president.canView("user-management")).toBe(false);
    // Nor do they hold the audit trail or the Error Log built on it.
    expect(president.canView("audit-log")).toBe(false);
    // Data tools, delivery status and Google Drive uploads sit behind these.
    expect(president.canUseDataTools).toBe(false);
    expect(president.isAdmin).toBe(false);
    expect(president.hasAdminReach).toBe(true);
  });
});

describe("member-level positions", () => {
  const positions = ["Secretary", "Organizer", "Evangelism Coordinator"];

  it("act as ordinary members on their own", () => {
    for (const position of positions) {
      const perms = buildPermissions(position, MILLISON);
      expect(perms.role).toBe("ordinary");
      expect(perms.readOnly).toBe(true);
      expect(perms.effectiveIsClassLeader).toBe(false);
      expect(perms.canView("dues")).toBe(true);
      expect(perms.canView("submissions")).toBe(false);
      expect(perms.canView("treasury")).toBe(false);
      expect(perms.canEdit("dues")).toBe(false);
      expect(perms.inScope(MILLISON)).toBe(true);
      expect(perms.inScope(REUBEN)).toBe(false);
      expect(scopeLabel(position, MILLISON)).toBe(MILLISON);
    }
  });

  it("take the Class Leader's access when they also lead their class", () => {
    for (const position of positions) {
      const perms = buildPermissions(position, MILLISON, true);
      expect(perms.role).toBe("class-leader");
      expect(perms.classScope).toBe(MILLISON);
      expect(perms.effectiveIsClassLeader).toBe(true);
      expect(perms.readOnly).toBe(false);
      expect(perms.canView("dues")).toBe(true);
      expect(perms.canView("submissions")).toBe(true);
      expect(perms.canView("reports")).toBe(true);
      expect(perms.canView("members")).toBe(true);
      // A Class Leader still has no ledger or budget reach.
      expect(perms.canView("treasury")).toBe(false);
      expect(perms.canView("budget")).toBe(false);
      expect(perms.canEdit("dues")).toBe(true);
      expect(perms.canEdit("submissions")).toBe(true);
      expect(perms.canEdit("treasury")).toBe(false);
      // Submitting is theirs; reviewing is an org-level decision.
      expect(perms.canApprove("submissions")).toBe(false);
      expect(perms.inScope(MILLISON)).toBe(true);
      expect(perms.inScope(REUBEN)).toBe(false);
      expect(scopeLabel(position, MILLISON, true)).toBe(MILLISON);
    }
  });

  it("never escalate a plain Member who carries the flag", () => {
    for (const position of ["Member", "Ordinary Member"]) {
      const perms = buildPermissions(position, MILLISON, true);
      expect(perms.role).toBe("ordinary");
      expect(perms.canEdit("dues")).toBe(false);
      expect(perms.canView("submissions")).toBe(false);
    }
    // A record with no position at all stays unlinked, flag or no flag.
    for (const position of [null, undefined]) {
      expect(buildPermissions(position, MILLISON, true).role).toBe("none");
    }
  });

  it("still lets a Secretary lead a different class than the one they hold", () => {
    // The class comes from the record, so the scope is the class they lead.
    const perms = buildPermissions("Secretary", REUBEN, true);
    expect(perms.classScope).toBe(REUBEN);
    expect(perms.inScope(REUBEN)).toBe(true);
    expect(perms.inScope(MILLISON)).toBe(false);
  });
});
