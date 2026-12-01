/**
 * Naming rules.
 *
 * Steward uses two names for a person. Notifications, dues notices, delivery
 * logs and the audit log's User column use the first name the dashboard greets
 * them by. Official papers — receipts, submission stamps and the ledger's
 * "recorded by" line — keep the whole name.
 *
 * Run with: bun test src/lib/__tests__/names.test.ts
 */

import { describe, expect, it } from "bun:test";
import { firstName, officialName } from "../names";

describe("firstName", () => {
  it("takes the first word of a profile name", () => {
    expect(firstName("Kofi Mensah")).toBe("Kofi");
    expect(firstName("  Ama   Boateng  ")).toBe("Ama");
  });
});

describe("officialName", () => {
  it("keeps the whole linked-profile name on official papers", () => {
    expect(
      officialName({ name: "Kofi", fullName: "Kofi Mensah" }),
    ).toBe("Kofi Mensah");
  });

  it("falls back to the short name when no full name is given", () => {
    expect(officialName({ name: "Kofi" })).toBe("Kofi");
    expect(officialName({ name: "Kofi", fullName: "   " })).toBe("Kofi");
  });

  it("falls back to the caller's default when nothing is known", () => {
    expect(officialName({}, "Unknown")).toBe("Unknown");
  });
});
