/**
 * Server-side class checks for the class-owned surfaces: submission review,
 * dues recording and the receipts a dues payment issues.
 *
 * The client filters decide what is shown; these tests pin that the server
 * refuses the same actions anyway, so no class can act on another class's
 * records by calling the API directly.
 *
 * Run with: bun test src/convex/__tests__/classSurfaceScope.test.ts
 */

import { describe, expect, it } from "bun:test";
import {
  enforceRecordClassScope,
  validateSubmissionTransition,
  type UserAuthz,
} from "../authz";
import { isDuesReceiptForDuesEditor } from "../data";

const MILLISON = "Millison";
const REUBEN = "Reuben";
const PERIOD = "2026-03";

function authz(
  role: UserAuthz["role"],
  classScope: string | null = null,
  email = "test@example.com",
): UserAuthz {
  return {
    userId: "test-user-id",
    role,
    classScope,
    isFirstAdmin: role === "admin" && !classScope,
    email,
    name: "Test User",
  };
}

type Row = Record<string, unknown>;

interface Store {
  members: Row[];
  dues: Row[];
  receipts: Row[];
}

/**
 * Minimal `records` table context: `query(...).withIndex(name, q => q.eq(...))`
 * with `first()` and `collect()`. The index range itself is not evaluated —
 * these tests exercise the scope decision, not Convex's index engine.
 */
function fakeCtx(store: Partial<Store>) {
  const tables: Store = { members: [], dues: [], receipts: [], ...store };
  const rowsOf = (collection: string) =>
    (tables[collection as keyof Store] ?? []).map((value) => ({ value }));
  return {
    db: {
      query: () => ({
        withIndex: (_index: string, build: (q: any) => void) => {
          const q: any = {
            eq(field: string, value: unknown) {
              q[field] = value;
              return q;
            },
          };
          build(q);
          const rows = rowsOf(q.collection);
          return {
            first: async () =>
              q.id === undefined
                ? null
                : (rows.find((row) => row.value.id === q.id) ?? null),
            collect: async () => rows,
          };
        },
      }),
    },
  };
}

type ReceiptCtx = Parameters<typeof isDuesReceiptForDuesEditor>[0];
type ScopeCtx = Parameters<typeof enforceRecordClassScope>[0];

const receiptCtx = (store: Partial<Store>) =>
  fakeCtx(store) as unknown as ReceiptCtx;
const scopeCtx = (store: Partial<Store>) =>
  fakeCtx(store) as unknown as ScopeCtx;

const MILLISON_MEMBER = {
  id: "m1",
  memberId: "MI-1607-2026-001",
  name: "Ama Serwaa",
  className: MILLISON,
};
const REUBEN_MEMBER = {
  id: "m2",
  memberId: "RE-1607-2026-001",
  name: "Patience Botchway",
  className: REUBEN,
};
const MILLISON_PAYMENT = {
  id: "d1",
  memberId: "m1",
  period: PERIOD,
  amountPaid: 1000,
  waived: false,
  deletedAt: null,
};
const REUBEN_PAYMENT = {
  id: "d2",
  memberId: "m2",
  period: PERIOD,
  amountPaid: 1000,
  waived: false,
  deletedAt: null,
};

/** The receipt a cash dues payment issues. */
function receipt(overrides: Row = {}): Row {
  return {
    id: "r1",
    type: "Monthly Dues",
    amount: 1000,
    number: "RCP-0001",
    verificationCode: "3K9QZ7VX2M",
    date: "2026-03-05",
    reference: "MI-1607-2026-001 · 2026-03",
    duesPaymentId: "d1",
    className: MILLISON,
    ...overrides,
  };
}

const store = (): Store => ({
  members: [MILLISON_MEMBER, REUBEN_MEMBER],
  dues: [MILLISON_PAYMENT, REUBEN_PAYMENT],
  receipts: [],
});

describe("dues receipts — one class only", () => {
  it("lets a Class Leader receipt their own class's payment", async () => {
    expect(
      await isDuesReceiptForDuesEditor(
        receiptCtx(store()),
        authz("class-leader", MILLISON),
        "r1",
        receipt(),
      ),
    ).toBe(true);
  });

  it("refuses a receipt for another class's payment", async () => {
    expect(
      await isDuesReceiptForDuesEditor(
        receiptCtx(store()),
        authz("class-leader", MILLISON),
        "r1",
        receipt({
          duesPaymentId: "d2",
          className: REUBEN,
          reference: "RE-1607-2026-001 · 2026-03",
        }),
      ),
    ).toBe(false);
  });

  it("refuses a receipt that claims a class other than the member's", async () => {
    expect(
      await isDuesReceiptForDuesEditor(
        receiptCtx(store()),
        authz("class-leader", MILLISON),
        "r1",
        receipt({ className: REUBEN }),
      ),
    ).toBe(false);
  });

  it("refuses taking over a receipt issued for another payment", async () => {
    expect(
      await isDuesReceiptForDuesEditor(
        receiptCtx({ ...store(), receipts: [receipt({ duesPaymentId: "d2" })] }),
        authz("class-leader", MILLISON),
        "r1",
        receipt(),
      ),
    ).toBe(false);
  });

  it("refuses an amount that does not match the payment", async () => {
    expect(
      await isDuesReceiptForDuesEditor(
        receiptCtx(store()),
        authz("class-leader", MILLISON),
        "r1",
        receipt({ amount: 900 }),
      ),
    ).toBe(false);
  });

  it("refuses a receipt for a waived payment", async () => {
    expect(
      await isDuesReceiptForDuesEditor(
        receiptCtx({
          ...store(),
          dues: [{ ...MILLISON_PAYMENT, amountPaid: 0, waived: true }],
        }),
        authz("class-leader", MILLISON),
        "r1",
        receipt({ amount: 0 }),
      ),
    ).toBe(false);
  });

  it("lets a Class Leader update a receipt to follow a corrected payment", async () => {
    const corrected = {
      ...MILLISON_PAYMENT,
      amountPaid: 1500,
      paidAt: "2026-03-06",
    };
    expect(
      await isDuesReceiptForDuesEditor(
        receiptCtx({
          ...store(),
          dues: [corrected, REUBEN_PAYMENT],
          receipts: [receipt()],
        }),
        authz("class-leader", MILLISON),
        "r1",
        receipt({ amount: 1500, date: "2026-03-06" }),
      ),
    ).toBe(true);
  });

  it("refuses a corrected receipt that does not match the payment amount", async () => {
    const corrected = {
      ...MILLISON_PAYMENT,
      amountPaid: 1500,
      paidAt: "2026-03-06",
    };
    expect(
      await isDuesReceiptForDuesEditor(
        receiptCtx({
          ...store(),
          dues: [corrected, REUBEN_PAYMENT],
          receipts: [receipt()],
        }),
        authz("class-leader", MILLISON),
        "r1",
        receipt({ amount: 1200, date: "2026-03-06" }),
      ),
    ).toBe(false);
  });

  it("lets a Class Leader cancel the receipt of a waived payment", async () => {
    const waived = { ...MILLISON_PAYMENT, amountPaid: 0, waived: true };
    expect(
      await isDuesReceiptForDuesEditor(
        receiptCtx({
          ...store(),
          dues: [waived, REUBEN_PAYMENT],
          receipts: [receipt()],
        }),
        authz("class-leader", MILLISON),
        "r1",
        receipt({ status: "Cancelled" }),
      ),
    ).toBe(true);
  });

  it("fails closed when the payment's member cannot be resolved", async () => {
    expect(
      await isDuesReceiptForDuesEditor(
        receiptCtx({ dues: [MILLISON_PAYMENT], members: [] }),
        authz("class-leader", MILLISON),
        "r1",
        receipt(),
      ),
    ).toBe(false);
  });

  it("lets a Member receipt only their own payment", async () => {
    const linked = {
      ...MILLISON_MEMBER,
      accountLinkedEmail: "member@example.com",
    };
    const ctx = receiptCtx({
      members: [linked, REUBEN_MEMBER],
      dues: [MILLISON_PAYMENT, REUBEN_PAYMENT],
      receipts: [],
    });
    expect(
      await isDuesReceiptForDuesEditor(
        ctx,
        authz("ordinary", MILLISON, "member@example.com"),
        "r1",
        receipt(),
      ),
    ).toBe(true);
    expect(
      await isDuesReceiptForDuesEditor(
        ctx,
        authz("ordinary", MILLISON, "member@example.com"),
        "r1",
        receipt({ duesPaymentId: "d2", className: REUBEN, amount: 1000 }),
      ),
    ).toBe(false);
  });

  it("lets an org role receipt any class", async () => {
    expect(
      await isDuesReceiptForDuesEditor(
        receiptCtx(store()),
        authz("admin"),
        "r1",
        receipt({ duesPaymentId: "d2", className: REUBEN }),
      ),
    ).toBe(true);
  });
});

describe("submission review and accept", () => {
  it("refuses a Class Leader accepting their own class's submission", () => {
    expect(() =>
      validateSubmissionTransition(
        "Submitted",
        "Accepted",
        authz("class-leader", MILLISON),
      ),
    ).toThrow("Treasurer, Finance Head, or Administrator");
  });

  it("refuses a Class Leader rejecting a submission too", () => {
    expect(() =>
      validateSubmissionTransition(
        "Submitted",
        "Rejected",
        authz("class-leader", MILLISON),
      ),
    ).toThrow("Treasurer, Finance Head, or Administrator");
  });

  it("lets a Treasurer accept a submission from any class", () => {
    expect(() =>
      validateSubmissionTransition(
        "Submitted",
        "Accepted",
        authz("treasurer", MILLISON),
      ),
    ).not.toThrow();
    expect(() =>
      validateSubmissionTransition("Submitted", "Accepted", authz("finance-head")),
    ).not.toThrow();
  });

  it("refuses a Class Leader writing another class's submission", async () => {
    let threw = false;
    try {
      await enforceRecordClassScope(
        scopeCtx(store()),
        authz("class-leader", MILLISON),
        "submissions",
        { className: REUBEN, period: PERIOD, status: "Submitted" },
      );
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  it("allows a Class Leader writing their own class's submission", async () => {
    await enforceRecordClassScope(
      scopeCtx(store()),
      authz("class-leader", MILLISON),
      "submissions",
      { className: MILLISON, period: PERIOD, status: "Submitted" },
    );
  });

  it("refuses editing a submission whose stored record is another class's", async () => {
    // The page passes the existing record through the same check, so a Class
    // Leader cannot take over a Reuben submission by rewriting its class.
    let threw = false;
    try {
      await enforceRecordClassScope(
        scopeCtx(store()),
        authz("class-leader", MILLISON),
        "submissions",
        { className: REUBEN, period: PERIOD, status: "Draft" },
      );
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });
});

describe("dues recording", () => {
  it("resolves the class from the member, not the request", async () => {
    await enforceRecordClassScope(
      scopeCtx(store()),
      authz("class-leader", MILLISON),
      "dues",
      { memberId: "m1", period: PERIOD, amountPaid: 1000 },
    );
  });

  it("refuses dues for a member of another class", async () => {
    let threw = false;
    try {
      await enforceRecordClassScope(
        scopeCtx(store()),
        authz("class-leader", MILLISON),
        "dues",
        // No className on the record: the class comes from member m2.
        { memberId: "m2", period: PERIOD, amountPaid: 1000 },
      );
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  it("fails closed when the member cannot be resolved", async () => {
    let threw = false;
    try {
      await enforceRecordClassScope(
        scopeCtx({ members: [] }),
        authz("class-leader", MILLISON),
        "dues",
        { memberId: "m2", period: PERIOD, amountPaid: 1000 },
      );
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  it("refuses an unassigned Class Leader entirely", async () => {
    let threw = false;
    try {
      await enforceRecordClassScope(
        scopeCtx(store()),
        authz("class-leader", null),
        "dues",
        { memberId: "m1", period: PERIOD, amountPaid: 1000 },
      );
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });
});
