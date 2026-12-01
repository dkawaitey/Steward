/**
 * The server applies the reactivation rule itself when a dues payment is
 * written (`data.ts`), so it must agree with the client that shows the progress
 * — a member the page calls reactivated has to be reactivated in the ledger.
 */

import { describe, expect, it } from "bun:test";

import {
  consecutiveRecordedPeriods as clientCoveredPeriods,
  REACTIVATION_PAY_COUNT as CLIENT_PAY_COUNT,
} from "../../lib/dues";
import {
  consecutiveRecordedPeriods as serverCoveredPeriods,
  REACTIVATION_PAY_COUNT as SERVER_PAY_COUNT,
} from "../duesCore";

const ID = "mem-1";

const member = {
  id: ID,
  duesStartPeriod: null,
  membershipStatus: "inactive" as const,
  membershipStatusManual: false,
  deletedAt: null,
};

function payment(period: string, deletedAt: number | null = null) {
  return { memberId: ID, period, deletedAt, amountPaid: 1_000 };
}

describe("server reactivation rule", () => {
  it("uses the same number of covered periods as the client", () => {
    expect(SERVER_PAY_COUNT).toBe(CLIENT_PAY_COUNT);
    expect(SERVER_PAY_COUNT).toBe(3);
  });

  it("covers the same streak as the client", () => {
    const payments = [
      payment("2026-01"),
      payment("2026-02"),
      payment("2026-03", 1_700_000_000_000),
      payment("2026-04"),
      payment("2026-05"),
    ];
    const options = { maxPeriods: SERVER_PAY_COUNT };
    // The recycled March payment stops the streak: anything before it is not
    // consecutive with the month being paid.
    expect(serverCoveredPeriods(member, payments, "2026-05", options)).toEqual([
      "2026-05",
      "2026-04",
    ]);
    expect(serverCoveredPeriods(member, payments, "2026-05", options)).toEqual(
      clientCoveredPeriods(member, payments, "2026-05", options),
    );
  });

  it("has no period to count without a member id", () => {
    expect(serverCoveredPeriods({ id: undefined }, [payment("2026-05")], "2026-05")).toEqual(
      [],
    );
  });
});
