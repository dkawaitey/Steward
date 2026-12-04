/**
 * The Youth President and the dual-role member positions, as the server
 * enforces them through the real `data` mutations.
 *
 * A client can call these mutations directly, so the rules have to hold here:
 * the President runs the ledger like the Administrator but cannot touch the
 * account controls, and a Secretary / Organizer / Evangelism Coordinator only
 * reaches their class's dues, submissions and reports once they also serve as
 * its Class Leader.
 *
 * Run with: bun test src/convex/__tests__/newRolesServer.test.ts
 */

import { describe, expect, it } from "bun:test";

import {
  EDIT_MODULES,
  canHoldClassLeaderDuties,
  isReviewerPosition,
  normalizePosition,
  validateSubmissionTransition,
  type UserAuthz,
} from "../authz";
import {
  api,
  createLinkedBackend,
  insertMember,
  type TestBackend,
} from "./convexTestHarness";

const PRESIDENT_EMAIL = "president@steward.test";
const PRESIDENT_NAME = "Kwame President";
const SECRETARY_EMAIL = "secretary@steward.test";
const SECRETARY_NAME = "Adjoa Secretary";
const MEMBER_EMAIL = "member@steward.test";
const MEMBER_NAME = "Yaw Member";

const MILLISON = "Millison";
const REUBEN = "Reuben";

/** The message the mutation was refused with, or a failure if it went through. */
async function refusalMessage(call: Promise<unknown>): Promise<string> {
  try {
    await call;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("Expected the mutation to be refused, but it succeeded.");
}

async function rowsIn(t: TestBackend, collection: string): Promise<number> {
  return await t.run(async (ctx) => {
    const rows = await ctx.db
      .query("records")
      .withIndex("by_collection", (q) => q.eq("collection", collection))
      .collect();
    return rows.length;
  });
}

function duesValue(memberId: string) {
  return {
    id: `dues-${memberId}-2026-03`,
    memberId,
    period: "2026-03",
    amountDue: 2_000,
    amountPaid: 2_000,
    waived: false,
    deletedAt: null,
    recordedBy: SECRETARY_NAME,
  };
}

function memberValue(
  id: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    name: "Adwoa Millison",
    className: MILLISON,
    leadershipPosition: "Member",
    membershipStatus: "active",
    accountLinkedEmail: null,
    deletedAt: null,
    ...overrides,
  };
}

function authz(role: UserAuthz["role"], classScope: string | null = null): UserAuthz {
  return {
    userId: "test-user-id",
    role,
    classScope,
    isFirstAdmin: false,
    email: "test@example.com",
    name: "Test User",
  };
}

/* ================================================================== */
/* Youth President — the Administrator's reach, minus the controls      */
/* ================================================================== */

describe("Youth President on the server", () => {
  it("maps the position to a role of its own, org-wide and not a reviewer", () => {
    expect(normalizePosition("Youth President")).toBe("Youth President");
    expect(isReviewerPosition("Youth President")).toBe(false);
    expect(EDIT_MODULES["youth-president"]).toContain("settings");
    expect(EDIT_MODULES["youth-president"]).toContain("members");
    expect(EDIT_MODULES["youth-president"]).not.toContain("audit-log");
  });

  it("may save the ministry settings", async () => {
    const { t, asUser } = await createLinkedBackend({
      email: PRESIDENT_EMAIL,
      name: PRESIDENT_NAME,
      className: MILLISON,
      leadershipPosition: "Youth President",
    });

    await asUser.mutation(api.data.upsert, {
      collection: "settings",
      id: "settings",
      value: { id: "settings", ministryName: "Gethsemane Youth Ministry" },
    });

    expect(await rowsIn(t, "settings")).toBe(1);
  });

  it("may add and edit member records", async () => {
    const { t, asUser } = await createLinkedBackend({
      email: PRESIDENT_EMAIL,
      name: PRESIDENT_NAME,
      className: MILLISON,
      leadershipPosition: "Youth President",
    });

    await asUser.mutation(api.data.upsert, {
      collection: "members",
      id: "mem-new",
      value: memberValue("mem-new", { name: "Esi New" }),
    });

    // Members live in a class; the President reaches every class.
    await asUser.mutation(api.data.upsert, {
      collection: "members",
      id: "mem-reuben",
      value: memberValue("mem-reuben", { className: REUBEN }),
    });

    expect(await rowsIn(t, "members")).toBe(3);
  });

  it("may record a collection but not accept or reject it", () => {
    const accept = () =>
      validateSubmissionTransition(
        "Submitted",
        "Accepted",
        authz("youth-president"),
      );
    const reject = () =>
      validateSubmissionTransition(
        "Submitted",
        "Rejected",
        authz("youth-president"),
      );
    expect(accept).toThrow();
    expect(reject).toThrow();
  });

  it("may not link a login identity to a member", async () => {
    const { t, asUser } = await createLinkedBackend({
      email: PRESIDENT_EMAIL,
      name: PRESIDENT_NAME,
      className: MILLISON,
      leadershipPosition: "Youth President",
    });
    await insertMember(t, memberValue("mem-unlinked", { name: "Esi Unlinked" }));

    const message = await refusalMessage(
      asUser.mutation(api.data.upsert, {
        collection: "members",
        id: "mem-unlinked",
        value: memberValue("mem-unlinked", {
          accountLinkedEmail: "someone@steward.test",
        }),
      }),
    );

    expect(message).toContain(
      "Only Administrators can link or unlink login accounts.",
    );
  });

  it("may still re-save a member whose identity is already linked", async () => {
    const { t, asUser } = await createLinkedBackend({
      email: PRESIDENT_EMAIL,
      name: PRESIDENT_NAME,
      className: MILLISON,
      leadershipPosition: "Youth President",
    });

    await asUser.mutation(api.data.upsert, {
      collection: "members",
      id: `member-${PRESIDENT_EMAIL}`,
      value: memberValue(`member-${PRESIDENT_EMAIL}`, {
        name: PRESIDENT_NAME,
        leadershipPosition: "Youth President",
        accountLinkedEmail: PRESIDENT_EMAIL,
      }),
    });

    expect(await rowsIn(t, "members")).toBe(1);
  });

  it("may not wipe the ledger", async () => {
    const { asUser } = await createLinkedBackend({
      email: PRESIDENT_EMAIL,
      name: PRESIDENT_NAME,
      className: MILLISON,
      leadershipPosition: "Youth President",
    });

    const message = await refusalMessage(
      asUser.mutation(api.data.clearAll, { confirm: "ERASE ALL DATA" }),
    );

    expect(message).toContain("Administrator access required.");
  });
});

/* ================================================================== */
/* Secretary / Organizer / Evangelism Coordinator                       */
/* ================================================================== */

describe("member-level positions on the server", () => {
  it("recognise the positions as able to carry Class Leader duties", () => {
    for (const position of [
      "Secretary",
      "Organizer",
      "Evangelism Coordinator",
    ]) {
      expect(canHoldClassLeaderDuties(position)).toBe(true);
    }
    // A plain Member cannot take on the extra access this way.
    expect(canHoldClassLeaderDuties("Member")).toBe(false);
    expect(canHoldClassLeaderDuties("Youth President")).toBe(false);
  });

  it("lets a Secretary who leads their class record that class's dues", async () => {
    const { t, asUser } = await createLinkedBackend({
      email: SECRETARY_EMAIL,
      name: SECRETARY_NAME,
      className: MILLISON,
      leadershipPosition: "Secretary",
      alsoClassLeader: true,
    });
    await insertMember(t, memberValue("mem-millison"));

    await asUser.mutation(api.data.upsert, {
      collection: "dues",
      id: "dues-mem-millison-2026-03",
      value: duesValue("mem-millison"),
    });

    expect(await rowsIn(t, "dues")).toBe(1);
  });

  it("refuses a Secretary who leads a class a payment for another class", async () => {
    const { t, asUser } = await createLinkedBackend({
      email: SECRETARY_EMAIL,
      name: SECRETARY_NAME,
      className: MILLISON,
      leadershipPosition: "Secretary",
      alsoClassLeader: true,
    });
    await insertMember(t, memberValue("mem-reuben", { className: REUBEN }));

    const message = await refusalMessage(
      asUser.mutation(api.data.upsert, {
        collection: "dues",
        id: "dues-mem-reuben-2026-03",
        value: duesValue("mem-reuben"),
      }),
    );

    expect(message).toContain("You do not have access to Reuben Class.");
    expect(await rowsIn(t, "dues")).toBe(0);
  });

  it("keeps a Secretary without the duties a read-only member", async () => {
    const { t, asUser } = await createLinkedBackend({
      email: SECRETARY_EMAIL,
      name: SECRETARY_NAME,
      className: MILLISON,
      leadershipPosition: "Secretary",
    });
    await insertMember(t, memberValue("mem-millison"));

    const message = await refusalMessage(
      asUser.mutation(api.data.upsert, {
        collection: "dues",
        id: "dues-mem-millison-2026-03",
        value: duesValue("mem-millison"),
      }),
    );

    expect(message).toContain("does not have permission to modify dues records");
    expect(await rowsIn(t, "dues")).toBe(0);
  });

  it("never lets a plain Member's flag unlock dues editing", async () => {
    const { t, asUser } = await createLinkedBackend({
      email: MEMBER_EMAIL,
      name: MEMBER_NAME,
      className: MILLISON,
      leadershipPosition: "Member",
      alsoClassLeader: true,
    });
    await insertMember(t, memberValue("mem-millison"));

    const message = await refusalMessage(
      asUser.mutation(api.data.upsert, {
        collection: "dues",
        id: "dues-mem-millison-2026-03",
        value: duesValue("mem-millison"),
      }),
    );

    expect(message).toContain("does not have permission to modify dues records");
  });

  it("keeps a dual-role Secretary out of the treasury", async () => {
    const { asUser } = await createLinkedBackend({
      email: SECRETARY_EMAIL,
      name: SECRETARY_NAME,
      className: MILLISON,
      leadershipPosition: "Secretary",
      alsoClassLeader: true,
    });

    const message = await refusalMessage(
      asUser.mutation(api.data.upsert, {
        collection: "transactions",
        id: "tx-1",
        value: {
          id: "tx-1",
          type: "Income",
          amount: 1_000,
          category: "Offerings",
          date: "2026-03-01",
          deletedAt: null,
        },
      }),
    );

    expect(message).toContain(
      "does not have permission to modify transactions records",
    );
  });

  it("keeps reviewing collections an org-level decision", () => {
    const transition = () =>
      validateSubmissionTransition(
        "Submitted",
        "Accepted",
        authz("class-leader", MILLISON),
      );
    expect(transition).toThrow();
  });
});
