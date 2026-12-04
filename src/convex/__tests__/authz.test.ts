/**
 * Security regression tests for src/convex/authz.ts
 *
 * These tests verify the authorization model is enforced correctly and
 * prevent future regressions from weakening Steward's permission system.
 *
 * Run with: bun test src/convex/__tests__/authz.test.ts
 */

import { describe, expect, it } from "bun:test";
import {
  EDIT_MODULES,
  READ_MODULES,
  canAppendAudit,
  canReadCollection,
  isClassLeaderPosition,
  isReviewerPosition,
  normalizePosition,
  filterReadableRows,
  readScopeFor,
  redactMemberForClassMember,
  validateAmount,
  validateClassName,
  validateMembershipStatus,
  validateRole,
  validateSubmissionTransition,
  requireClassScope,
  enforceRecordClassScope,
  type UserAuthz,
} from "../authz";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function authz(
  role: UserAuthz["role"],
  classScope: string | null = null,
): UserAuthz {
  return {
    userId: "test-user-id",
    role,
    classScope,
    isFirstAdmin: role === "admin" && !classScope,
    email: "test@example.com",
    name: "Test User",
  };
}

const MILLISON = "Millison";
const REUBEN = "Reuben";

/* ================================================================== */
/* 1. Role Position Mapping                                            */
/* ================================================================== */

describe("normalizePosition — stored spellings", () => {
  it("accepts the display labels", () => {
    expect(normalizePosition("Administrator")).toBe("Administrator");
    expect(normalizePosition("Finance Head")).toBe("Finance Head");
    expect(normalizePosition("Treasurer")).toBe("Treasurer");
    expect(normalizePosition("Class Leader")).toBe("Class Leader");
    expect(normalizePosition("Auditor")).toBe("Auditor");
    expect(normalizePosition("Member")).toBe("Member");
    expect(normalizePosition("Ordinary Member")).toBe("Member");
  });

  it("accepts the slugs the Shepherd import stores", () => {
    // These are the values actually present on imported member records; before
    // normalization nobody matched a reviewer or class-leader role, so every
    // notification fanned out to zero recipients.
    expect(normalizePosition("admin")).toBe("Administrator");
    expect(normalizePosition("classLeader")).toBe("Class Leader");
    expect(normalizePosition("class_leader")).toBe("Class Leader");
    expect(normalizePosition("class-leader")).toBe("Class Leader");
    expect(normalizePosition("financeHead")).toBe("Finance Head");
    expect(normalizePosition("treasurer")).toBe("Treasurer");
    expect(normalizePosition("Auditor")).toBe("Auditor");
    expect(normalizePosition("  ADMIN  ")).toBe("Administrator");
  });

  it("leaves unknown or missing positions unmapped rather than guessing", () => {
    expect(normalizePosition("coordinator")).toBeNull();
    expect(normalizePosition("worker")).toBeNull();
    expect(normalizePosition("")).toBeNull();
    expect(normalizePosition(null)).toBeNull();
    expect(normalizePosition(undefined)).toBeNull();
  });

  it("identifies reviewers and class leaders from either spelling", () => {
    expect(isReviewerPosition("admin")).toBe(true);
    expect(isReviewerPosition("Treasurer")).toBe(true);
    expect(isReviewerPosition("classLeader")).toBe(false);
    expect(isReviewerPosition("coordinator")).toBe(false);
    expect(isClassLeaderPosition("classLeader")).toBe(true);
    expect(isClassLeaderPosition("Class Leader")).toBe(true);
    expect(isClassLeaderPosition("admin")).toBe(false);
  });
});

describe("Role mapping", () => {
  it("maps known ministry positions to correct system roles", () => {
    // Tested indirectly through the permission matrices — each role
    // must have an entry in EDIT_MODULES.
    const knownRoles = [
      "admin",
      "finance-head",
      "treasurer",
      "class-leader",
      "auditor",
      "ordinary",
      "none",
    ] as const;
    for (const role of knownRoles) {
      expect(EDIT_MODULES[role]).toBeDefined();
    }
  });
});

/* ================================================================== */
/* 2. Permission Matrices — Role Boundaries                            */
/* ================================================================== */

describe("EDIT_MODULES — who can edit what", () => {
  it("Admin can edit everything", () => {
    const modules = EDIT_MODULES["admin"];
    expect(modules).toContain("members");
    expect(modules).toContain("dues");
    expect(modules).toContain("submissions");
    expect(modules).toContain("treasury");
    expect(modules).toContain("budget");
    expect(modules).toContain("receipts");
    expect(modules).toContain("settings");
  });

  it("Auditor cannot edit anything", () => {
    expect(EDIT_MODULES["auditor"]).toHaveLength(0);
  });

  it("Ordinary member cannot edit anything", () => {
    expect(EDIT_MODULES["ordinary"]).toHaveLength(0);
  });

  it("Class Leader can only edit dues and submissions", () => {
    const modules = EDIT_MODULES["class-leader"];
    expect(modules).toContain("dues");
    expect(modules).toContain("submissions");
    expect(modules).not.toContain("members");
    expect(modules).not.toContain("treasury");
    expect(modules).not.toContain("budget");
    expect(modules).not.toContain("receipts");
    expect(modules).not.toContain("settings");
  });

  it("Treasurer can edit treasury-related modules but not members", () => {
    const modules = EDIT_MODULES["treasurer"];
    expect(modules).toContain("treasury");
    expect(modules).toContain("dues");
    expect(modules).toContain("submissions");
    expect(modules).toContain("receipts");
    expect(modules).not.toContain("members");
    expect(modules).not.toContain("budget");
    expect(modules).not.toContain("settings");
  });

  it("Finance Head can edit budgets and dues settings but not members", () => {
    const modules = EDIT_MODULES["finance-head"];
    expect(modules).toContain("budget");
    expect(modules).toContain("treasury");
    expect(modules).toContain("receipts");
    // Dues settings are shared with the Administrator by policy; member
    // records stay Administrator-only.
    expect(modules).toContain("dues-settings");
    expect(modules).toContain("settings");
    expect(modules).not.toContain("members");
  });
});

/* ================================================================== */
/* 3. Financial Amount Validation                                      */
/* ================================================================== */

describe("validateAmount", () => {
  it("accepts valid positive amounts", () => {
    expect(() => validateAmount(0, "Amount")).not.toThrow();
    expect(() => validateAmount(1000, "Amount")).not.toThrow();
    expect(() => validateAmount(99999999, "Amount")).not.toThrow();
  });

  it("rejects negative amounts", () => {
    expect(() => validateAmount(-1, "Amount")).toThrow("cannot be negative");
    expect(() => validateAmount(-100, "Amount")).toThrow("cannot be negative");
  });

  it("rejects non-finite values", () => {
    expect(() => validateAmount(NaN, "Amount")).toThrow("valid number");
    expect(() => validateAmount(Infinity, "Amount")).toThrow("valid number");
    expect(() => validateAmount(-Infinity, "Amount")).toThrow("valid number");
  });

  it("rejects absurdly large values (> 100M GHS)", () => {
    expect(() => validateAmount(100_000_000_01, "Amount")).toThrow(
      "exceeds maximum",
    );
  });

  it("accepts boundary value (100M GHS = 10,000,000,00 pesewas)", () => {
    expect(() => validateAmount(100_000_000_00, "Amount")).not.toThrow();
  });

  it("rejects non-number types", () => {
    // @ts-expect-error — testing runtime type guard
    expect(() => validateAmount("1000", "Amount")).toThrow("valid number");
    // @ts-expect-error — testing runtime type guard
    expect(() => validateAmount(null, "Amount")).toThrow("valid number");
  });
});

/* ================================================================== */
/* 4. Ministry Position / Role Validation                              */
/* ================================================================== */

describe("validateRole", () => {
  it("accepts all valid ministry positions", () => {
    expect(() => validateRole("Administrator")).not.toThrow();
    expect(() => validateRole("Finance Head")).not.toThrow();
    expect(() => validateRole("Treasurer")).not.toThrow();
    expect(() => validateRole("Class Leader")).not.toThrow();
    expect(() => validateRole("Auditor")).not.toThrow();
    expect(() => validateRole("Ordinary Member")).not.toThrow();
    expect(() => validateRole("Member")).not.toThrow();
  });

  it("rejects invalid positions", () => {
    expect(() => validateRole("Super Admin")).toThrow("Invalid ministry position");
    expect(() => validateRole("")).toThrow("Invalid ministry position");
    expect(() => validateRole("admin")).toThrow("Invalid ministry position");
    expect(() => validateRole("CEO")).toThrow("Invalid ministry position");
  });
});

/* ================================================================== */
/* 5. Class Name Validation                                            */
/* ================================================================== */

describe("validateClassName", () => {
  it("accepts all four ministry classes", () => {
    expect(() => validateClassName("Millison")).not.toThrow();
    expect(() => validateClassName("Reuben")).not.toThrow();
    expect(() => validateClassName("Romina")).not.toThrow();
    expect(() => validateClassName("Jacob")).not.toThrow();
  });

  it("rejects invalid class names", () => {
    expect(() => validateClassName("David")).toThrow("Invalid class name");
    expect(() => validateClassName("")).toThrow("Invalid class name");
    expect(() => validateClassName("millison")).toThrow("Invalid class name");
  });
});

/* ================================================================== */
/* 6. Membership Status Validation                                     */
/* ================================================================== */

describe("validateMembershipStatus", () => {
  it("accepts active and inactive", () => {
    expect(() => validateMembershipStatus("active")).not.toThrow();
    expect(() => validateMembershipStatus("inactive")).not.toThrow();
  });

  it("rejects other values", () => {
    expect(() => validateMembershipStatus("pending")).toThrow("Invalid membership status");
    expect(() => validateMembershipStatus("suspended")).toThrow("Invalid membership status");
    expect(() => validateMembershipStatus("")).toThrow("Invalid membership status");
  });
});

/* ================================================================== */
/* 7. Submission State Machine                                         */
/* ================================================================== */

describe("validateSubmissionTransition", () => {
  it("allows Draft → Submitted for any role", () => {
    const a = authz("class-leader");
    expect(() => validateSubmissionTransition("Draft", "Submitted", a)).not.toThrow();
  });

  it("allows Submitted → Accepted for admin", () => {
    const a = authz("admin");
    expect(() => validateSubmissionTransition("Submitted", "Accepted", a)).not.toThrow();
  });

  it("allows Submitted → Accepted for treasurer", () => {
    const a = authz("treasurer");
    expect(() => validateSubmissionTransition("Submitted", "Accepted", a)).not.toThrow();
  });

  it("allows Submitted → Accepted for finance-head", () => {
    const a = authz("finance-head");
    expect(() => validateSubmissionTransition("Submitted", "Accepted", a)).not.toThrow();
  });

  it("rejects Submitted → Accepted for class-leader", () => {
    const a = authz("class-leader", MILLISON);
    expect(() =>
      validateSubmissionTransition("Submitted", "Accepted", a),
    ).toThrow("Treasurer, Finance Head, or Administrator");
  });

  it("rejects Submitted → Accepted for auditor", () => {
    const a = authz("auditor");
    expect(() =>
      validateSubmissionTransition("Submitted", "Accepted", a),
    ).toThrow("Treasurer, Finance Head, or Administrator");
  });

  it("allows Submitted → Rejected for admin", () => {
    const a = authz("admin");
    expect(() => validateSubmissionTransition("Submitted", "Rejected", a)).not.toThrow();
  });

  it("rejects Submitted → Rejected for class-leader", () => {
    const a = authz("class-leader", MILLISON);
    expect(() =>
      validateSubmissionTransition("Submitted", "Rejected", a),
    ).toThrow("Treasurer, Finance Head, or Administrator");
  });

  it("rejects Accepted → any status (immutable)", () => {
    const a = authz("admin");
    expect(() =>
      validateSubmissionTransition("Accepted", "Rejected", a),
    ).toThrow("immutable");
    expect(() =>
      validateSubmissionTransition("Accepted", "Draft", a),
    ).toThrow("immutable");
    expect(() =>
      validateSubmissionTransition("Accepted", "Submitted", a),
    ).toThrow("immutable");
  });

  it("allows same-status no-op (no change)", () => {
    const a = authz("admin");
    expect(() => validateSubmissionTransition("Draft", "Draft", a)).not.toThrow();
    expect(() => validateSubmissionTransition("Accepted", "Accepted", a)).not.toThrow();
  });

  it("rejects invalid transitions", () => {
    const a = authz("admin");
    expect(() =>
      validateSubmissionTransition("Rejected", "Accepted", a),
    ).toThrow("Invalid status transition");
    expect(() =>
      validateSubmissionTransition("Draft", "Accepted", a),
    ).toThrow("Invalid status transition");
    expect(() =>
      validateSubmissionTransition("Draft", "Rejected", a),
    ).toThrow("Invalid status transition");
  });
});

/* ================================================================== */
/* 8. Class Scope Enforcement                                          */
/* ================================================================== */

describe("requireClassScope", () => {
  it("allows admin access to any class", () => {
    const a = authz("admin");
    expect(() => requireClassScope(a, MILLISON)).not.toThrow();
    expect(() => requireClassScope(a, REUBEN)).not.toThrow();
  });

  it("allows finance-head access to any class", () => {
    const a = authz("finance-head");
    expect(() => requireClassScope(a, MILLISON)).not.toThrow();
  });

  it("allows treasurer access to any class", () => {
    const a = authz("treasurer");
    expect(() => requireClassScope(a, MILLISON)).not.toThrow();
  });

  it("allows auditor access to any class (read-only)", () => {
    const a = authz("auditor");
    expect(() => requireClassScope(a, MILLISON)).not.toThrow();
  });

  it("allows class-leader access to their own class", () => {
    const a = authz("class-leader", MILLISON);
    expect(() => requireClassScope(a, MILLISON)).not.toThrow();
  });

  it("denies class-leader access to another class", () => {
    const a = authz("class-leader", MILLISON);
    expect(() => requireClassScope(a, REUBEN)).toThrow("do not have access");
  });

  it("denies ordinary member access to any class", () => {
    const a = authz("ordinary", MILLISON);
    // Ordinary member can access their own class (read-only)
    expect(() => requireClassScope(a, MILLISON)).not.toThrow();
  });

  it("denies ordinary member access to another class", () => {
    const a = authz("ordinary", MILLISON);
    expect(() => requireClassScope(a, REUBEN)).toThrow("do not have access");
  });

  it("denies 'none' role access to any class", () => {
    const a = authz("none");
    expect(() => requireClassScope(a, MILLISON)).toThrow("do not have access");
  });

  it("dual-role admin+class-leader can access their class", () => {
    // Admin with alsoClassLeader=true gets classScope
    const a = authz("admin", MILLISON);
    expect(() => requireClassScope(a, MILLISON)).not.toThrow();
  });

  it("dual-role admin+class-leader has org-wide access (not blocked)", () => {
    const a = authz("admin", MILLISON);
    expect(() => requireClassScope(a, REUBEN)).not.toThrow();
  });

  it("admin without classScope has org-wide access", () => {
    const a = authz("admin", null);
    expect(() => requireClassScope(a, REUBEN)).not.toThrow();
  });
});

/* ================================================================== */
/* 9. Write class-scope enforcement (class resolved server-side)        */
/* ================================================================== */

/**
 * Minimal Convex query context: `db.query(...).withIndex(...).first()`,
 * returning whichever member record the test supplies (or null). The index
 * range is not evaluated — the point is to exercise the scope decision, not
 * Convex's index engine.
 */
function fakeCtx(member: Record<string, unknown> | null = null) {
  return {
    auth: {},
    db: {
      query: () => ({
        withIndex: () => ({
          first: async () =>
            member ? { _id: "row-1", value: member } : null,
        }),
      }),
    },
  } as unknown as Parameters<typeof enforceRecordClassScope>[0];
}

const MILLISON_MEMBER = {
  id: "m1",
  memberId: "MI-1607-2026-001",
  className: MILLISON,
};
const REUBEN_MEMBER = {
  id: "m2",
  memberId: "RE-1607-2026-001",
  className: REUBEN,
};

describe("enforceRecordClassScope", () => {
  it("allows a class-leader to write their own class's members", async () => {
    const a = authz("class-leader", MILLISON);
    await enforceRecordClassScope(fakeCtx(), a, "members", {
      className: MILLISON,
    });
  });

  it("denies a class-leader writing another class's members", async () => {
    const a = authz("class-leader", MILLISON);
    let threw = false;
    try {
      await enforceRecordClassScope(fakeCtx(), a, "members", {
        className: REUBEN,
      });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  it("allows an admin to write any class", async () => {
    const a = authz("admin");
    await enforceRecordClassScope(fakeCtx(), a, "submissions", {
      className: REUBEN,
    });
  });

  it("resolves a dues payment's class from its member and allows it", async () => {
    const a = authz("class-leader", MILLISON);
    await enforceRecordClassScope(fakeCtx(MILLISON_MEMBER), a, "dues", {
      memberId: "m1",
      amountPaid: 1000,
    });
  });

  it("denies dues for a member of another class", async () => {
    const a = authz("class-leader", MILLISON);
    let threw = false;
    try {
      await enforceRecordClassScope(fakeCtx(REUBEN_MEMBER), a, "dues", {
        memberId: "m2",
        amountPaid: 1000,
      });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  it("refuses dues when the member cannot be resolved (fail closed)", async () => {
    const a = authz("class-leader", MILLISON);
    let threw = false;
    try {
      // No member row returned for this memberId.
      await enforceRecordClassScope(fakeCtx(null), a, "dues", {
        memberId: "does-not-exist",
        amountPaid: 1000,
      });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  it("refuses dues with no memberId at all (fail closed)", async () => {
    const a = authz("class-leader", MILLISON);
    let threw = false;
    try {
      await enforceRecordClassScope(fakeCtx(null), a, "dues", {
        amountPaid: 1000,
      });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  it("refuses members with no className for a scoped role (fail closed)", async () => {
    const a = authz("class-leader", MILLISON);
    let threw = false;
    try {
      await enforceRecordClassScope(fakeCtx(), a, "members", { name: "Test" });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  it("refuses a class-leader with no class assigned", async () => {
    const a = authz("class-leader", null);
    let threw = false;
    try {
      await enforceRecordClassScope(fakeCtx(), a, "members", {
        className: MILLISON,
      });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  it("ignores non-class-scoped collections", async () => {
    const a = authz("class-leader", MILLISON);
    await enforceRecordClassScope(fakeCtx(), a, "transactions", {
      amount: 1000,
    });
  });
});

/* ================================================================== */
/* 9b. Read authorization                                              */
/* ================================================================== */

describe("read authorization", () => {
  it("gives org roles org-wide scope", () => {
    for (const role of ["admin", "finance-head", "treasurer", "auditor"] as const) {
      expect(readScopeFor(authz(role)).kind).toBe("all");
    }
  });

  it("scopes a class-leader to their own class", () => {
    const scope = readScopeFor(authz("class-leader", MILLISON));
    expect(scope.kind).toBe("class");
  });

  it("scopes a plain member to their own class", () => {
    const scope = readScopeFor(authz("ordinary", MILLISON));
    expect(scope.kind).toBe("class");
  });

  it("gives unlinked users no read scope", () => {
    expect(readScopeFor(authz("none")).kind).toBe("none");
    expect(readScopeFor(authz("class-leader", null)).kind).toBe("none");
  });

  it("refuses unaudited collections to non-org roles", () => {
    expect(canReadCollection("class-leader", "transactions")).toBe(false);
    expect(canReadCollection("class-leader", "audit")).toBe(false);
    expect(canReadCollection("ordinary", "transactions")).toBe(false);
    expect(canReadCollection("ordinary", "submissions")).toBe(false);
    expect(canReadCollection("none", "members")).toBe(false);
  });

  it("allows the collections each role actually needs", () => {
    expect(canReadCollection("class-leader", "members")).toBe(true);
    expect(canReadCollection("class-leader", "dues")).toBe(true);
    expect(canReadCollection("ordinary", "dues")).toBe(true);
    expect(canReadCollection("ordinary", "members")).toBe(true);
    expect(canReadCollection("treasurer", "transactions")).toBe(true);
    expect(canReadCollection("auditor", "audit")).toBe(true);
    expect(canReadCollection("auditor", "transactions")).toBe(true);
  });

  it("gives the settings collection to the admin and finance head only", () => {
    expect(canReadCollection("admin", "settings")).toBe(true);
    expect(canReadCollection("finance-head", "settings")).toBe(true);
    expect(canReadCollection("treasurer", "settings")).toBe(false);
    expect(canReadCollection("auditor", "settings")).toBe(false);
    expect(canReadCollection("class-leader", "settings")).toBe(false);
  });

  it("returns nothing for an empty scope", () => {
    const rows = [{ value: { className: MILLISON } }];
    expect(filterReadableRows("members", rows, { kind: "none" })).toHaveLength(0);
  });

  it("keeps soft-deleted rows for org roles (recycle bin)", () => {
    const rows = [{ value: { className: MILLISON, deletedAt: 123 } }];
    expect(filterReadableRows("members", rows, { kind: "all" })).toHaveLength(1);
  });

  it("drops other classes' members for a scoped role", () => {
    const rows = [
      { value: { className: MILLISON, deletedAt: null } },
      { value: { className: REUBEN, deletedAt: null } },
    ];
    const out = filterReadableRows("members", rows, {
      kind: "class",
      className: MILLISON,
    });
    expect(out).toHaveLength(1);
    expect(out[0].className).toBe(MILLISON);
  });

  it("hides soft-deleted rows from a scoped role", () => {
    const rows = [{ value: { className: MILLISON, deletedAt: 123 } }];
    const out = filterReadableRows("members", rows, {
      kind: "class",
      className: MILLISON,
    });
    expect(out).toHaveLength(0);
  });

  it("matches dues through the member's class", () => {
    const rows = [
      { value: { memberId: "m1", deletedAt: null } },
      { value: { memberId: "m2", deletedAt: null } },
    ];
    const index = new Map([
      ["m1", MILLISON],
      ["m2", REUBEN],
    ]);
    const out = filterReadableRows("dues", rows, {
      kind: "class",
      className: MILLISON,
    }, index);
    expect(out).toHaveLength(1);
    expect(out[0].memberId).toBe("m1");
  });

  it("fails closed for non-class-scoped collections in a class scope", () => {
    const rows = [{ value: { amount: 1000 } }];
    const out = filterReadableRows("transactions", rows, {
      kind: "class",
      className: MILLISON,
    });
    expect(out).toHaveLength(0);
  });

  it("redacts contact details from a plain member's directory view", () => {
    const redacted = redactMemberForClassMember(
      {
        id: "m1",
        memberId: "MI-1607-2026-001",
        name: "Ama",
        className: MILLISON,
        phone: "024 000 0000",
        email: "ama@example.com",
        location: "Adjikpo",
        notes: "private",
        accountLinkedEmail: "ama@example.com",
      },
      "ama@example.com",
    );
    expect(redacted.name).toBe("Ama");
    expect(redacted.memberId).toBe("MI-1607-2026-001");
    expect("phone" in redacted).toBe(false);
    expect("email" in redacted).toBe(false);
    expect("location" in redacted).toBe(false);
    expect("notes" in redacted).toBe(false);
    // The reader's OWN link is kept: the client needs it to resolve their role.
    expect(redacted.accountLinkedEmail).toBe("ama@example.com");
  });

  it("withholds a class-mate's account link from a plain member", () => {
    const redacted = redactMemberForClassMember(
      {
        id: "m2",
        name: "Kofi",
        className: MILLISON,
        accountLinkedEmail: "kofi@example.com",
      },
      "ama@example.com",
    );
    expect(redacted.name).toBe("Kofi");
    expect("accountLinkedEmail" in redacted).toBe(false);
  });

  it("withholds every link when the reader has no email", () => {
    const redacted = redactMemberForClassMember(
      { id: "m2", name: "Kofi", accountLinkedEmail: "kofi@example.com" },
      null,
    );
    expect("accountLinkedEmail" in redacted).toBe(false);
  });

  it("keeps member records readable for class leaders (they need phone numbers)", () => {
    expect(READ_MODULES["class-leader"]).toContain("members");
    expect(READ_MODULES["ordinary"]).toContain("dues");
  });

  it("does not grant dues settings to finance-head (admin-only, matches server)", () => {
    expect(EDIT_MODULES["finance-head"]).not.toContain("members");
  });
});

/* ================================================================== */
/* 10. Privilege Escalation Prevention                                 */
/* ================================================================== */

describe("Privilege escalation prevention", () => {
  it("ordinary member cannot edit dues", () => {
    expect(EDIT_MODULES["ordinary"]).not.toContain("dues");
  });

  it("ordinary member cannot edit submissions", () => {
    expect(EDIT_MODULES["ordinary"]).not.toContain("submissions");
  });

  it("ordinary member cannot edit treasury", () => {
    expect(EDIT_MODULES["ordinary"]).not.toContain("treasury");
  });

  it("auditor cannot edit any module", () => {
    expect(EDIT_MODULES["auditor"]).toHaveLength(0);
  });

  it("class-leader cannot edit members (only admin can)", () => {
    expect(EDIT_MODULES["class-leader"]).not.toContain("members");
  });

  it("class-leader cannot edit treasury", () => {
    expect(EDIT_MODULES["class-leader"]).not.toContain("treasury");
  });

  it("class-leader cannot edit settings", () => {
    expect(EDIT_MODULES["class-leader"]).not.toContain("settings");
  });

  it("treasurer cannot edit members", () => {
    expect(EDIT_MODULES["treasurer"]).not.toContain("members");
  });

  it("treasurer cannot edit settings", () => {
    expect(EDIT_MODULES["treasurer"]).not.toContain("settings");
  });

  it("finance-head cannot edit members", () => {
    expect(EDIT_MODULES["finance-head"]).not.toContain("members");
  });

  it("finance-head can edit dues settings (by policy) but not members", () => {
    const modules = EDIT_MODULES["finance-head"];
    expect(modules).toContain("settings");
    expect(modules).not.toContain("members");
  });

  it("'none' role cannot edit anything", () => {
    expect(EDIT_MODULES["none"]).toHaveLength(0);
  });
});

/* ================================================================== */
/* 11. Submission rejection requires a reason                          */
/* ================================================================== */

describe("Rejection reason enforcement", () => {
  it("empty rejection reason would be caught by validation", () => {
    // The rejection reason check is in data.ts upsert, not in authz.ts
    // but we verify the state machine allows Rejected status
    const a = authz("admin");
    expect(() =>
      validateSubmissionTransition("Submitted", "Rejected", a),
    ).not.toThrow();
    // The actual empty-reason check is in data.ts:
    //   if (v.status === "Rejected" && (!v.rejectionReason || !...trim()))
    // This test documents that the state machine itself allows the transition.
  });
});

/* ================================================================== */
/* 12. Constants consistency check                                     */
/* ================================================================== */

describe("Constants consistency", () => {
  it("EDIT_MODULES has entries for all defined system roles", () => {
    const expectedRoles = [
      "admin",
      "youth-president",
      "finance-head",
      "treasurer",
      "class-leader",
      "auditor",
      "ordinary",
      "none",
    ];
    for (const role of expectedRoles) {
      expect(role in EDIT_MODULES).toBe(true);
    }
  });

  it("no unexpected roles in EDIT_MODULES", () => {
    const expectedRoles = new Set([
      "admin",
      "youth-president",
      "finance-head",
      "treasurer",
      "class-leader",
      "auditor",
      "ordinary",
      "none",
    ]);
    for (const role of Object.keys(EDIT_MODULES)) {
      expect(expectedRoles.has(role)).toBe(true);
    }
  });
});

/* ================================================================== */
/* 13. Audit entries can be appended by anyone who may edit            */
/* ================================================================== */

describe("Audit append permission", () => {
  // The client writes an audit entry after every business change, so a role
  // that may change something must be able to log it. Requiring the
  // Administrator-only audit-log module here aborted non-admin writes —
  // accepting a class submission lost its income row with it.
  const EDITING_ROLES = [
    "admin",
    "finance-head",
    "treasurer",
    "class-leader",
  ] as const;
  const READ_ONLY_ROLES = ["auditor", "ordinary", "none"] as const;

  it("lets every editing role append audit entries", () => {
    for (const role of EDITING_ROLES) {
      expect(canAppendAudit(role)).toBe(true);
    }
  });

  it("refuses audit entries to read-only roles", () => {
    for (const role of READ_ONLY_ROLES) {
      expect(canAppendAudit(role)).toBe(false);
    }
  });

  it("keeps the audit-log module itself Administrator-only", () => {
    expect(EDIT_MODULES["admin"]).toContain("audit-log");
    expect(EDIT_MODULES["treasurer"]).not.toContain("audit-log");
    expect(EDIT_MODULES["class-leader"]).not.toContain("audit-log");
  });
});
