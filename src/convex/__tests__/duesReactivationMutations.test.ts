/**
 * The reactivation rule as the server actually applies it.
 *
 * These call the real `data.upsert` and `data.batchUpsert` handlers against the
 * in-memory backend, so a dormant member coming back (or not) is asserted on
 * the stored member record and the audit trail, not on a copy of the streak
 * helper.
 */

import { describe, expect, it } from "bun:test";

import {
  api,
  createAdminBackend,
  type TestBackend,
} from "./convexTestHarness";

const MEMBER_ID = "mem-1";
const REACTIVATED = "Member reactivated by dues payments";

function memberValue(overrides: Record<string, unknown> = {}) {
  return {
    id: MEMBER_ID,
    name: "Kofi Mensah",
    className: "Millison",
    leadershipPosition: "Member",
    membershipStatus: "inactive",
    membershipStatusManual: false,
    duesStartPeriod: null,
    deletedAt: null,
    ...overrides,
  };
}

function paymentValue(period: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `dues-${period}`,
    memberId: MEMBER_ID,
    period,
    amountDue: 2_000,
    amountPaid: 2_000,
    waived: false,
    deletedAt: null,
    recordedBy: "Ama Admin",
    ...overrides,
  };
}

async function seedMember(
  t: TestBackend,
  overrides: Record<string, unknown> = {},
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("records", {
      collection: "members",
      id: MEMBER_ID,
      value: memberValue(overrides),
    });
  });
}

async function seedPayment(t: TestBackend, period: string): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("records", {
      collection: "dues",
      id: `dues-${period}`,
      value: paymentValue(period),
    });
  });
}

async function readMember(t: TestBackend): Promise<Record<string, unknown>> {
  const value = await t.run(async (ctx) => {
    const row = await ctx.db
      .query("records")
      .withIndex("by_collection_id", (q) =>
        q.eq("collection", "members").eq("id", MEMBER_ID),
      )
      .first();
    return row?.value;
  });
  return value as Record<string, unknown>;
}

async function reactivationAudits(t: TestBackend): Promise<number> {
  return await t.run(async (ctx) => {
    const rows = await ctx.db
      .query("records")
      .withIndex("by_collection", (q) => q.eq("collection", "audit"))
      .collect();
    return rows.filter(
      (row) => (row.value as Record<string, unknown>).action === REACTIVATED,
    ).length;
  });
}

describe("dues reactivation through the server mutations", () => {
  it("upsert brings a dormant member back on the third covered period", async () => {
    const { t, asAdmin } = await createAdminBackend();
    await seedMember(t);
    await seedPayment(t, "2026-01");
    await seedPayment(t, "2026-02");

    await asAdmin.mutation(api.data.upsert, {
      collection: "dues",
      id: "dues-2026-03",
      value: paymentValue("2026-03"),
    });

    expect((await readMember(t)).membershipStatus).toBe("active");
    expect(await reactivationAudits(t)).toBe(1);
  });

  it("batchUpsert brings a dormant member back from one import", async () => {
    const { t, asAdmin } = await createAdminBackend();
    await seedMember(t);

    // Three covered months arrive together, as a data push or a bulk import
    // of past payments would deliver them.
    await asAdmin.mutation(api.data.batchUpsert, {
      collection: "dues",
      records: ["2026-01", "2026-02", "2026-03"].map((period) => ({
        id: `dues-${period}`,
        value: paymentValue(period),
      })),
    });

    expect((await readMember(t)).membershipStatus).toBe("active");
    // One reactivation, one audit entry — even though three rows were written.
    expect(await reactivationAudits(t)).toBe(1);
  });

  it("a gap in the imported months breaks the streak", async () => {
    const { t, asAdmin } = await createAdminBackend();
    await seedMember(t);

    // January, then a missing February, then March and April: the longest
    // run ending at a paid period is two months.
    await asAdmin.mutation(api.data.batchUpsert, {
      collection: "dues",
      records: ["2026-01", "2026-03", "2026-04"].map((period) => ({
        id: `dues-${period}`,
        value: paymentValue(period),
      })),
    });

    expect((await readMember(t)).membershipStatus).toBe("inactive");
    expect(await reactivationAudits(t)).toBe(0);
  });

  it("a manual deactivation wins even with three covered periods", async () => {
    const { t, asAdmin } = await createAdminBackend();
    await seedMember(t, { membershipStatusManual: true });

    await asAdmin.mutation(api.data.batchUpsert, {
      collection: "dues",
      records: ["2026-01", "2026-02", "2026-03"].map((period) => ({
        id: `dues-${period}`,
        value: paymentValue(period),
      })),
    });

    expect((await readMember(t)).membershipStatus).toBe("inactive");
    expect((await readMember(t)).membershipStatusManual).toBe(true);
    expect(await reactivationAudits(t)).toBe(0);
  });
});
