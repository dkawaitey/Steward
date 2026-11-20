/**
 * Regression tests for the member edit path.
 *
 * The Member Directory is the single source of truth for ministry positions, so
 * an edited position must land on `leadershipPosition` (not a stray `position`
 * key) and must re-derive the system role. These tests exist because a previous
 * bug spread the form's `position` field onto the record and left the stored
 * position — and therefore the user's permissions — unchanged.
 *
 * Run with: bun test src/lib/__tests__/member-patch.test.ts
 */

import { describe, expect, it } from "bun:test";
import { applyMemberPatch, describeMemberChanges } from "../member-patch";
import { buildPermissions, roleForPosition } from "../roles";
import type { Member } from "../db";

function member(overrides: Partial<Member> = {}): Member {
  return {
    id: "m1",
    shepherdId: "MI-1607-2026-001",
    memberId: "MI-1607-2026-001",
    name: "Ama Serwaa",
    gender: "Female",
    phone: "024 000 0000",
    email: "ama@example.com",
    location: "Millison",
    className: "Millison",
    leadershipPosition: "Member",
    membershipStatus: "active",
    membershipDate: "2026-07-16",
    duesStartPeriod: null,
    notes: "",
    accountLinkedEmail: null,
    accountLinkedName: null,
    accountLinkedAt: null,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    dirty: false,
    lastSyncedAt: null,
    alsoClassLeader: false,
    ...overrides,
  };
}

describe("applyMemberPatch — ministry position", () => {
  it("writes the edited position to leadershipPosition", () => {
    const next = applyMemberPatch(member(), { position: "Treasurer" }, 42);
    expect(next.leadershipPosition).toBe("Treasurer");
    expect(next.updatedAt).toBe(42);
    expect(next.dirty).toBe(true);
  });

  it("never leaves a stray `position` key on the record", () => {
    const next = applyMemberPatch(member(), { position: "Auditor" });
    expect("position" in next).toBe(false);
    expect(Object.keys(next).includes("position")).toBe(false);
  });

  it("re-derives the system role from the new position", () => {
    const before = member({ leadershipPosition: "Member" });
    const after = applyMemberPatch(before, { position: "Treasurer" });
    expect(roleForPosition(before.leadershipPosition)).toBe("ordinary");
    expect(roleForPosition(after.leadershipPosition)).toBe("treasurer");
    // …and the permission change actually lands.
    expect(buildPermissions(before.leadershipPosition, "Millison").canEdit("treasury")).toBe(
      false,
    );
    expect(buildPermissions(after.leadershipPosition, "Millison").canEdit("treasury")).toBe(
      true,
    );
  });

  it("accepts the shortened \"Member\" position", () => {
    const next = applyMemberPatch(member({ leadershipPosition: "Administrator" }), {
      position: "Member",
    });
    expect(next.leadershipPosition).toBe("Member");
    expect(roleForPosition(next.leadershipPosition)).toBe("ordinary");
    expect(buildPermissions(next.leadershipPosition, "Millison").canEdit("members")).toBe(
      false,
    );
  });

  it("clears the dual Class Leader flag when the new position cannot hold it", () => {
    const next = applyMemberPatch(
      member({ leadershipPosition: "Administrator", alsoClassLeader: true }),
      { position: "Member" },
    );
    expect(next.alsoClassLeader).toBe(false);
  });

  it("keeps the dual Class Leader flag for eligible finance positions", () => {
    const next = applyMemberPatch(
      member({ leadershipPosition: "Treasurer", alsoClassLeader: true }),
      { position: "Finance Head" },
    );
    expect(next.alsoClassLeader).toBe(true);
  });

  it("does not clear the dual flag when the position is untouched", () => {
    const next = applyMemberPatch(
      member({ leadershipPosition: "Administrator", alsoClassLeader: true }),
      { name: "Ama S." },
    );
    expect(next.alsoClassLeader).toBe(true);
  });
});

describe("applyMemberPatch — every other form field", () => {
  it("persists each edited field", () => {
    const next = applyMemberPatch(member(), {
      name: "Ama Serwaa Boateng",
      gender: "Female",
      phone: "055 111 2222",
      email: "ama.b@example.com",
      location: "Adjikpo",
      className: "Reuben",
      membershipStatus: "inactive",
      membershipDate: "2026-08-01",
      notes: "Transferred from Millison",
      alsoClassLeader: false,
    });
    expect(next.name).toBe("Ama Serwaa Boateng");
    expect(next.phone).toBe("055 111 2222");
    expect(next.email).toBe("ama.b@example.com");
    expect(next.location).toBe("Adjikpo");
    expect(next.className).toBe("Reuben");
    expect(next.membershipStatus).toBe("inactive");
    expect(next.membershipDate).toBe("2026-08-01");
    expect(next.notes).toBe("Transferred from Millison");
  });

  it("leaves untouched fields and identity fields alone", () => {
    const before = member({ leadershipPosition: "Class Leader" });
    const next = applyMemberPatch(before, { phone: "020 999 0000" });
    expect(next.id).toBe(before.id);
    expect(next.memberId).toBe(before.memberId);
    expect(next.leadershipPosition).toBe("Class Leader");
    expect(next.className).toBe("Millison");
    expect(next.membershipStatus).toBe("active");
    expect(next.accountLinkedEmail).toBe(null);
  });
});

describe("describeMemberChanges — audit trail", () => {
  it("reports a readable before/after for a position change", () => {
    const before = member({ leadershipPosition: "Member" });
    const after = applyMemberPatch(before, { position: "Class Leader" });
    const changes = describeMemberChanges(before, after);
    expect(changes?.previous).toContain("Position: Member");
    expect(changes?.next).toContain("Position: Class Leader");
    expect(changes?.roleRelevant).toBe(true);
  });

  it("flags class and status changes as role-relevant", () => {
    const before = member();
    const after = applyMemberPatch(before, { className: "Jacob" });
    expect(describeMemberChanges(before, after)?.roleRelevant).toBe(true);
  });

  it("records non-role fields without claiming a role change", () => {
    const before = member();
    const after = applyMemberPatch(before, { phone: "020 123 4567" });
    const changes = describeMemberChanges(before, after);
    expect(changes?.previous).toContain("Phone: 024 000 0000");
    expect(changes?.next).toContain("Phone: 020 123 4567");
    expect(changes?.roleRelevant).toBe(false);
  });

  it("returns null when nothing changed", () => {
    const before = member();
    const after = applyMemberPatch(before, {});
    expect(describeMemberChanges(before, after)).toBeNull();
  });
});
