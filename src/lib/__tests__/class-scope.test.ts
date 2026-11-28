/**
 * Client-side class scoping for submissions, dues recording and receipts.
 *
 * The pages must never offer an action another class's records would refuse,
 * and a URL filter must never widen what a scoped role can see. The server
 * repeats every rule (see convex/__tests__/classSurfaceScope.test.ts).
 *
 * Run with: bun test src/lib/__tests__/class-scope.test.ts
 */

import { describe, expect, it } from "bun:test";
import type { DuesPayment, Member } from "../db";
import {
  canRecordDuesFor,
  canReviewSubmissions,
  canSubmitSubmission,
  classesInScope,
  visibleSubmissions,
  type ScopedSubmission,
} from "../class-scope";
import { CLASSES } from "../constants";
import { duesReceiptFields } from "../dues";
import { buildPermissions } from "../roles";

const MILLISON = "Millison";
const REUBEN = "Reuben";

const leader = buildPermissions("Class Leader", MILLISON);
const unassignedLeader = buildPermissions("Class Leader", null);
const admin = buildPermissions("Administrator");
const treasurer = buildPermissions("Treasurer");
const financeHead = buildPermissions("Finance Head");
const auditor = buildPermissions("Auditor");
const ordinary = buildPermissions("Member", MILLISON);

type SubmissionRow = ScopedSubmission & { id: string };

function submission(
  overrides: Partial<SubmissionRow> & { id: string },
): SubmissionRow {
  return {
    className: MILLISON,
    status: "Submitted",
    period: "2026-03",
    deletedAt: null,
    createdAt: 1,
    ...overrides,
  };
}

describe("visibleSubmissions", () => {
  const rows = [
    submission({ id: "millison", createdAt: 2 }),
    submission({
      id: "reuben",
      className: REUBEN,
      period: "2026-04",
      status: "Draft",
      createdAt: 3,
    }),
    submission({ id: "bin", deletedAt: 1, createdAt: 4 }),
  ];

  it("shows a Class Leader only their own class", () => {
    expect(visibleSubmissions(rows, leader).map((s) => s.id)).toEqual([
      "millison",
    ]);
  });

  it("does not widen when the URL asks for another class", () => {
    expect(
      visibleSubmissions(rows, leader, { classFilter: REUBEN }),
    ).toEqual([]);
  });

  it("filters a class for an org role without crossing classes", () => {
    expect(
      visibleSubmissions(rows, admin, { classFilter: REUBEN }).map((s) => s.id),
    ).toEqual(["reuben"]);
  });

  it("applies the status and period filters on top of the scope", () => {
    expect(
      visibleSubmissions(rows, admin, { statusFilter: "Draft" }).map((s) => s.id),
    ).toEqual(["reuben"]);
    expect(
      visibleSubmissions(rows, admin, { period: "2026-03" }).map((s) => s.id),
    ).toEqual(["millison"]);
  });

  it("refuses a Member (no submissions module) even for their own class", () => {
    expect(visibleSubmissions(rows, ordinary)).toEqual([]);
  });

  it("leaves an unassigned Class Leader with nothing", () => {
    expect(visibleSubmissions(rows, unassignedLeader)).toEqual([]);
  });
});

describe("submission actions", () => {
  it("lets a Class Leader submit only their own class", () => {
    expect(canSubmitSubmission(leader, { className: MILLISON })).toBe(true);
    expect(canSubmitSubmission(leader, { className: REUBEN })).toBe(false);
  });

  it("lets an unassigned Class Leader submit nothing", () => {
    expect(canSubmitSubmission(unassignedLeader, { className: MILLISON })).toBe(
      false,
    );
  });

  it("lets org finance roles submit for any class", () => {
    expect(canSubmitSubmission(treasurer, { className: REUBEN })).toBe(true);
    expect(canSubmitSubmission(admin, { className: REUBEN })).toBe(true);
  });

  it("keeps review (accept/reject) away from every class-scoped role", () => {
    expect(canReviewSubmissions(leader)).toBe(false);
    expect(canReviewSubmissions(unassignedLeader)).toBe(false);
    expect(canReviewSubmissions(ordinary)).toBe(false);
    expect(canReviewSubmissions(auditor)).toBe(false);
  });

  it("lets the finance roles review", () => {
    expect(canReviewSubmissions(treasurer)).toBe(true);
    expect(canReviewSubmissions(financeHead)).toBe(true);
    expect(canReviewSubmissions(admin)).toBe(true);
  });

  it("offers a filter only the classes the caller may see", () => {
    expect(classesInScope(leader, CLASSES)).toEqual([MILLISON]);
    expect(classesInScope(unassignedLeader, CLASSES)).toEqual([]);
    expect(classesInScope(admin, CLASSES)).toEqual([...CLASSES]);
    expect(classesInScope(ordinary, CLASSES)).toEqual([MILLISON]);
  });
});

describe("canRecordDuesFor", () => {
  const ownClassMember = { id: "m1", className: MILLISON };
  const otherClassMember = { id: "m2", className: REUBEN };

  it("lets a Class Leader record their own class only", () => {
    expect(canRecordDuesFor(leader, ownClassMember)).toBe(true);
    expect(canRecordDuesFor(leader, otherClassMember)).toBe(false);
  });

  it("lets an unassigned Class Leader record nothing", () => {
    expect(canRecordDuesFor(unassignedLeader, ownClassMember)).toBe(false);
  });

  it("lets org finance roles record any class", () => {
    expect(canRecordDuesFor(treasurer, otherClassMember)).toBe(true);
    expect(canRecordDuesFor(admin, otherClassMember)).toBe(true);
  });

  it("keeps a read-only Auditor out", () => {
    expect(canRecordDuesFor(auditor, ownClassMember)).toBe(false);
  });

  it("lets a Member record only their own linked record", () => {
    expect(canRecordDuesFor(ordinary, ownClassMember, "m1")).toBe(true);
    expect(canRecordDuesFor(ordinary, otherClassMember, "m1")).toBe(false);
    expect(canRecordDuesFor(ordinary, ownClassMember, null)).toBe(false);
  });
});

describe("duesReceiptFields", () => {
  const payment = { period: "2026-03" } as Pick<DuesPayment, "period">;

  it("takes the receipt's class and name from the member record", () => {
    const fields = duesReceiptFields(payment, {
      memberId: "MI-1607-2026-001",
      name: "Ama Serwaa",
      className: MILLISON,
    } as Pick<Member, "memberId" | "name" | "className">);
    expect(fields).toEqual({
      reference: "MI-1607-2026-001 · 2026-03",
      memberName: "Ama Serwaa",
      className: MILLISON,
    });
  });

  it("claims no class when the member cannot be resolved", () => {
    expect(duesReceiptFields(payment, null)).toEqual({
      reference: "DUES-2026-03",
    });
  });

  it("omits an empty member name and class instead of stamping blanks", () => {
    expect(
      duesReceiptFields(payment, {
        memberId: "MI-2",
        name: "",
        className: "",
      } as Pick<Member, "memberId" | "name" | "className">),
    ).toEqual({ reference: "MI-2 · 2026-03" });
  });
});
