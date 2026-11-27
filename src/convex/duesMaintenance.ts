/**
 * Automatic member dormancy.
 *
 * A member who goes three whole dues months without a single record — no cash,
 * no waiver, nothing — is marked inactive, which takes them out of the expected
 * collection and stops the reminder runs chasing them. A manual decision always
 * wins: the status button on the Members page stamps `membershipStatusManual`,
 * and this job never touches a member carrying that flag.
 *
 * Runs monthly on the closed month (see crons.ts), so a month that is still
 * being collected never counts against anybody.
 */

import { internalMutation } from "./_generated/server";
import {
  AUTO_INACTIVE_MISSED_PERIODS,
  consecutiveMissedPeriods,
  duesAmountForPeriod,
  lastClosedPeriod,
  loadDuesPayments,
  loadMembers,
  loadSettings,
  periodLabel,
} from "./duesCore";

export const autoInactivateDormantMembers = internalMutation({
  args: {},
  handler: async (ctx) => {
    const endPeriod = lastClosedPeriod();
    // Nothing is owed until the ministry has configured a dues amount, so a
    // deployment without one must never mark its whole roster dormant.
    const dueAmount = duesAmountForPeriod(
      await loadSettings(ctx),
      endPeriod,
    );
    if (!(dueAmount > 0)) {
      return { checked: 0, inactivated: 0, memberIds: [], skipped: "no dues amount" };
    }

    const members = await loadMembers(ctx);
    const payments = await loadDuesPayments(ctx);
    const inactivated: string[] = [];
    const now = Date.now();

    for (const member of members) {
      if (!member.id) continue;
      if (member.deletedAt) continue;
      if (member.membershipStatus !== "active") continue;
      if (member.membershipStatusManual) continue;

      const missed = consecutiveMissedPeriods(member, payments, endPeriod, {
        maxPeriods: AUTO_INACTIVE_MISSED_PERIODS,
      });
      if (missed.length < AUTO_INACTIVE_MISSED_PERIODS) continue;

      const row = await ctx.db
        .query("records")
        .withIndex("by_collection_id", (q) =>
          q.eq("collection", "members").eq("id", member.id as string),
        )
        .first();
      if (!row) continue;

      const value = (row.value ?? {}) as Record<string, unknown>;
      await ctx.db.patch(row._id, {
        value: {
          ...value,
          membershipStatus: "inactive",
          updatedAt: now,
          dirty: true,
        },
      });

      const auditId = `audit-auto-inactive-${member.id}-${now}`;
      await ctx.db.insert("records", {
        collection: "audit",
        id: auditId,
        value: {
          id: auditId,
          action: "Member marked inactive automatically",
          module: "members",
          actorName: "Steward automation",
          actorEmail: null,
          memberId: member.id,
          recordId: member.id,
          timestamp: now,
          previous: "active",
          next: "inactive",
          reason: `No dues recorded for ${AUTO_INACTIVE_MISSED_PERIODS} consecutive periods (${missed
            .map(periodLabel)
            .join(", ")}).`,
        },
      });
      inactivated.push(member.id);
    }

    return {
      checked: members.length,
      inactivated: inactivated.length,
      memberIds: inactivated,
    };
  },
});
