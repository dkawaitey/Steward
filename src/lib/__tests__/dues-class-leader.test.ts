/**
 * A class's dues receipt is "Received by" its Class Leader, even when an
 * Administrator records the payment for the class. These pin who counts as the
 * leader of a class.
 */

import { describe, expect, it } from "bun:test";

import {
  classLeaderFor,
  classLeaderNameFor,
  countsAsClassLeader,
  otherClassLeaders,
} from "../dues";

function member(overrides: Record<string, unknown> = {}) {
  return {
    name: "Kofi Mensah",
    className: "Millison",
    leadershipPosition: "Member",
    alsoClassLeader: false,
    deletedAt: null,
    ...overrides,
  } as {
    id: string;
    memberId: string;
    name: string;
    className: string;
    leadershipPosition: string;
    alsoClassLeader: boolean;
    createdAt: number;
    deletedAt: number | null;
  };
}

describe("classLeaderFor", () => {
  it("finds the dedicated Class Leader of the class", () => {
    const leader = member({ name: "Ama Boateng", leadershipPosition: "Class Leader" });
    expect(
      classLeaderNameFor([member(), leader, member({ className: "Adom" })], "Millison"),
    ).toBe("Ama Boateng");
  });

  it("counts an Administrator who also leads the class", () => {
    const dual = member({
      name: "Yaw Owusu",
      leadershipPosition: "Administrator",
      alsoClassLeader: true,
    });
    expect(classLeaderNameFor([member(), dual], "Millison")).toBe("Yaw Owusu");
  });

  it("prefers a dedicated Class Leader over a dual-role one", () => {
    const dual = member({
      name: "Yaw Owusu",
      leadershipPosition: "Treasurer",
      alsoClassLeader: true,
    });
    const leader = member({ name: "Ama Boateng", leadershipPosition: "Class Leader" });
    expect(classLeaderFor([dual, leader], "Millison")?.name).toBe("Ama Boateng");
  });

  it("recognises imported position spellings", () => {
    const leader = member({ name: "Ama Boateng", leadershipPosition: "classLeader" });
    expect(classLeaderNameFor([leader], "Millison")).toBe("Ama Boateng");
  });

  it("credits the earliest-registered leader when a class has two", () => {
    const older = member({
      id: "m-old",
      memberId: "AD-0101-2025-001",
      name: "Ama Boateng",
      leadershipPosition: "Class Leader",
      createdAt: 100,
    });
    const newer = member({
      id: "m-new",
      memberId: "AD-0202-2026-004",
      name: "Yaw Owusu",
      leadershipPosition: "Class Leader",
      createdAt: 200,
    });
    // The answer must not depend on the order the members happen to load in.
    expect(classLeaderNameFor([older, newer], "Millison")).toBe("Ama Boateng");
    expect(classLeaderNameFor([newer, older], "Millison")).toBe("Ama Boateng");
  });

  it("falls back to membership ID when leaders registered at the same time", () => {
    const first = member({
      id: "m-2",
      memberId: "AD-0101-2026-001",
      name: "Yaw Owusu",
      leadershipPosition: "Class Leader",
      createdAt: 100,
    });
    const second = member({
      id: "m-1",
      memberId: "AD-0101-2026-002",
      name: "Ama Boateng",
      leadershipPosition: "Class Leader",
      createdAt: 100,
    });
    expect(classLeaderNameFor([second, first], "Millison")).toBe("Yaw Owusu");
  });

  it("keeps a dedicated leader ahead of a dual-role one registered earlier", () => {
    const dual = member({
      id: "m-dual",
      name: "Yaw Owusu",
      leadershipPosition: "Treasurer",
      alsoClassLeader: true,
      createdAt: 100,
    });
    const dedicated = member({
      id: "m-leader",
      name: "Ama Boateng",
      leadershipPosition: "Class Leader",
      createdAt: 200,
    });
    expect(classLeaderNameFor([dual, dedicated], "Millison")).toBe("Ama Boateng");
  });

  it("ignores other classes, plain members and removed leaders", () => {
    expect(classLeaderNameFor([member()], "Millison")).toBeNull();
    expect(
      classLeaderNameFor(
        [member({ leadershipPosition: "Class Leader", className: "Adom" })],
        "Millison",
      ),
    ).toBeNull();
    expect(
      classLeaderNameFor(
        [member({ leadershipPosition: "Class Leader", deletedAt: Date.now() })],
        "Millison",
      ),
    ).toBeNull();
    expect(classLeaderNameFor([], "Millison")).toBeNull();
  });
});

describe("otherClassLeaders", () => {
  const existing = member({
    id: "m-existing",
    memberId: "AD-0101-2025-001",
    name: "Ama Boateng",
    leadershipPosition: "Class Leader",
    createdAt: 100,
  });

  it("reports the leader already on the register", () => {
    const leaders = otherClassLeaders([existing, member()], {
      id: null,
      className: "Millison",
      leadershipPosition: "Class Leader",
      alsoClassLeader: false,
    });
    expect(leaders.map((m) => m.name)).toEqual(["Ama Boateng"]);
  });

  it("does not report the member being edited as a conflict with themselves", () => {
    expect(
      otherClassLeaders([existing], {
        id: "m-existing",
        className: "Millison",
        leadershipPosition: "Class Leader",
        alsoClassLeader: false,
      }),
    ).toEqual([]);
  });

  it("reports nothing for a member who does not lead or leads another class", () => {
    const candidate = {
      id: "m-new",
      className: "Millison",
      leadershipPosition: "Member",
      alsoClassLeader: false,
    };
    expect(otherClassLeaders([existing], candidate)).toEqual([]);
    expect(
      otherClassLeaders([existing], {
        ...candidate,
        className: "Reuben",
        leadershipPosition: "Class Leader",
      }),
    ).toEqual([]);
  });

  it("reports nothing when the class has no other leader", () => {
    expect(
      otherClassLeaders([member()], {
        id: null,
        className: "Millison",
        leadershipPosition: "Class Leader",
      }),
    ).toEqual([]);
  });
});

describe("countsAsClassLeader", () => {
  it("counts dedicated and flagged dual-role leaders only", () => {
    expect(countsAsClassLeader({ leadershipPosition: "Class Leader" })).toBe(true);
    expect(
      countsAsClassLeader({ leadershipPosition: "Administrator", alsoClassLeader: true }),
    ).toBe(true);
    expect(
      countsAsClassLeader({ leadershipPosition: "Administrator", alsoClassLeader: false }),
    ).toBe(false);
    expect(countsAsClassLeader({ leadershipPosition: "Member" })).toBe(false);
  });
});
