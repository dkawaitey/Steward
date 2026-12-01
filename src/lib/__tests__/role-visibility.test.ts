/**
 * Administrator-only modules, seen from every other role.
 *
 * The sidebar and every page guard read `canView`, so a module that no other
 * role can view is exactly a page those roles cannot find. The server repeats
 * the same rule (see convex/__tests__/authz.test.ts).
 *
 * Run with: bun test src/lib/__tests__/role-visibility.test.ts
 */

import { describe, expect, it } from "bun:test";
import { buildPermissions } from "../roles";

const OTHER_POSITIONS = [
  "Finance Head",
  "Treasurer",
  "Class Leader",
  "Auditor",
  "Member",
  null,
  undefined,
];

describe("administrator-only modules", () => {
  it("is the only role that can find them", () => {
    for (const module of ["user-management", "settings"] as const) {
      expect(buildPermissions("Administrator", "Millison").canView(module)).toBe(
        true,
      );
      for (const position of OTHER_POSITIONS) {
        expect(buildPermissions(position, "Millison").canView(module)).toBe(
          false,
        );
      }
    }
  });

  it("leaves the audit log to the administrator and the auditor", () => {
    expect(buildPermissions("Administrator").canView("audit-log")).toBe(true);
    expect(buildPermissions("Auditor").canView("audit-log")).toBe(true);
    for (const position of [
      "Finance Head",
      "Treasurer",
      "Class Leader",
      "Member",
      null,
      undefined,
    ]) {
      expect(buildPermissions(position).canView("audit-log")).toBe(false);
    }
  });

  it("derives the administrator role only from the Administrator position", () => {
    expect(buildPermissions("Administrator").role).toBe("admin");
    for (const position of OTHER_POSITIONS) {
      expect(buildPermissions(position).role).not.toBe("admin");
    }
  });
});
