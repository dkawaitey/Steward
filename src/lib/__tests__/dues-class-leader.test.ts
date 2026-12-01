/**
 * A class's dues receipt is "Received by" its Class Leader, even when an
 * Administrator records the payment for the class. These pin who counts as the
 * leader of a class.
 */

import { describe, expect, it } from "bun:test";

import { classLeaderFor, classLeaderNameFor } from "../dues";

function member(overrides: Record<string, unknown> = {}) {
  return {
    name: "Kofi Mensah",
    className: "Millison",
    leadershipPosition: "Member",
    alsoClassLeader: false,
    deletedAt: null,
    ...overrides,
  } as {
    name: string;
    className: string;
    leadershipPosition: string;
    alsoClassLeader: boolean;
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
