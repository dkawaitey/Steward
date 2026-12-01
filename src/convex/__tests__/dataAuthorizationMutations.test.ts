/**
 * Authorization as the server enforces it, through the real `data` mutations.
 *
 * A client can call these mutations directly, so the checks have to hold here
 * and not only in the UI: a Class Leader may write only their own class's dues,
 * and an account with no role (or no session at all) may write nothing.
 */

import { describe, expect, it } from "bun:test";

import {
  api,
  createBackend,
  createLinkedBackend,
  insertMember,
  type TestBackend,
} from "./convexTestHarness";

const LEADER_EMAIL = "kofi@steward.test";
const LEADER_NAME = "Kofi Mensah";

function duesValue(
  memberId: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: `dues-${memberId}-2026-03`,
    memberId,
    period: "2026-03",
    amountDue: 2_000,
    amountPaid: 2_000,
    waived: false,
    deletedAt: null,
    recordedBy: LEADER_NAME,
    ...overrides,
  };
}

/**
 * The message the mutation was refused with, or a failure if it went through.
 *
 * Bun's own `expect` has no `rejects`, and the refused call has to be awaited
 * before its message can be asserted.
 */
async function refusalMessage(call: Promise<unknown>): Promise<string> {
  try {
    await call;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("Expected the mutation to be refused, but it succeeded.");
}

async function duesRowCount(t: TestBackend): Promise<number> {
  return await t.run(async (ctx) => {
    const rows = await ctx.db
      .query("records")
      .withIndex("by_collection", (q) => q.eq("collection", "dues"))
      .collect();
    return rows.length;
  });
}

describe("data.ts authorization", () => {
  it("refuses a class leader writing dues for another class", async () => {
    const { t, asUser } = await createLinkedBackend({
      email: LEADER_EMAIL,
      name: LEADER_NAME,
      className: "Millison",
    });
    await insertMember(t, {
      id: "mem-reuben",
      name: "Yaa Reuben",
      className: "Reuben",
      leadershipPosition: "Member",
      membershipStatus: "active",
      deletedAt: null,
    });

    // The payment claims the leader's own class, but a dues record carries no
    // class of its own — the server resolves it from the member row.
    const message = await refusalMessage(
      asUser.mutation(api.data.upsert, {
        collection: "dues",
        id: "dues-mem-reuben-2026-03",
        value: duesValue("mem-reuben", { className: "Millison" }),
      }),
    );

    expect(message).toContain("You do not have access to Reuben Class.");
    expect(await duesRowCount(t)).toBe(0);
  });

  it("refuses a class leader's batch import for another class", async () => {
    const { t, asUser } = await createLinkedBackend({
      email: LEADER_EMAIL,
      name: LEADER_NAME,
      className: "Millison",
    });
    await insertMember(t, {
      id: "mem-jacob",
      name: "Kwesi Jacob",
      className: "Jacob",
      leadershipPosition: "Member",
      membershipStatus: "active",
      deletedAt: null,
    });

    const message = await refusalMessage(
      asUser.mutation(api.data.batchUpsert, {
        collection: "dues",
        records: [
          {
            id: "dues-mem-jacob-2026-03",
            value: duesValue("mem-jacob"),
          },
        ],
      }),
    );

    expect(message).toContain("You do not have access to Jacob Class.");
    expect(await duesRowCount(t)).toBe(0);
  });

  it("lets a class leader write dues for their own class", async () => {
    const { t, asUser } = await createLinkedBackend({
      email: LEADER_EMAIL,
      name: LEADER_NAME,
      className: "Millison",
    });
    await insertMember(t, {
      id: "mem-millison",
      name: "Adwoa Millison",
      className: "Millison",
      leadershipPosition: "Member",
      membershipStatus: "active",
      deletedAt: null,
    });

    await asUser.mutation(api.data.upsert, {
      collection: "dues",
      id: "dues-mem-millison-2026-03",
      value: duesValue("mem-millison"),
    });

    expect(await duesRowCount(t)).toBe(1);
  });

  it("refuses a signed-in account that is not linked to any member", async () => {
    const { t, asUser } = await createLinkedBackend({
      email: LEADER_EMAIL,
      name: LEADER_NAME,
      className: "Millison",
    });
    // A second account with no linked member profile: no role, no class.
    const unlinkedId = await t.run((ctx) =>
      ctx.db.insert("users", {
        email: "stranger@steward.test",
        name: "Unlinked Stranger",
      }),
    );
    const asStranger = t.withIdentity({
      subject: unlinkedId,
      email: "stranger@steward.test",
      name: "Unlinked Stranger",
    });
    await insertMember(t, {
      id: "mem-millison",
      name: "Adwoa Millison",
      className: "Millison",
      leadershipPosition: "Member",
      membershipStatus: "active",
      deletedAt: null,
    });

    const message = await refusalMessage(
      asStranger.mutation(api.data.upsert, {
        collection: "dues",
        id: "dues-mem-millison-2026-03",
        value: duesValue("mem-millison"),
      }),
    );

    expect(message).toContain("does not have permission to modify dues records");
    // Link or no link, the leader's own write is unaffected.
    await asUser.mutation(api.data.upsert, {
      collection: "dues",
      id: "dues-mem-millison-2026-03",
      value: duesValue("mem-millison"),
    });
    expect(await duesRowCount(t)).toBe(1);
  });

  it("refuses a signed-out caller", async () => {
    const t = createBackend();
    await insertMember(t, {
      id: "mem-millison",
      name: "Adwoa Millison",
      className: "Millison",
      leadershipPosition: "Member",
      membershipStatus: "active",
      deletedAt: null,
    });

    const message = await refusalMessage(
      t.mutation(api.data.upsert, {
        collection: "dues",
        id: "dues-mem-millison-2026-03",
        value: duesValue("mem-millison"),
      }),
    );

    expect(message).toContain("Not authenticated.");
    expect(await duesRowCount(t)).toBe(0);
  });
});
