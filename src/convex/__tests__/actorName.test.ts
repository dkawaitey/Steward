/**
 * How Steward names the person who performed an action.
 *
 * A recorded payment, a delivery log row and an audit entry all name the actor
 * the way the dashboard greets them: the first name on the linked member
 * profile. The account name is the fallback, and the email only the last resort.
 *
 * Run with: bun test src/convex/__tests__/actorName.test.ts
 */

import { describe, expect, it } from "bun:test";
import { actorDisplayName, firstName } from "../authz";

describe("firstName", () => {
  it("takes the first word of a profile name", () => {
    expect(firstName("Kofi Mensah")).toBe("Kofi");
    expect(firstName("  Ama   Boateng  ")).toBe("Ama");
    expect(firstName("Comfort")).toBe("Comfort");
  });

  it("has nothing to show for an empty name", () => {
    expect(firstName("")).toBeNull();
    expect(firstName("   ")).toBeNull();
    expect(firstName(null)).toBeNull();
    expect(firstName(undefined)).toBeNull();
  });
});

describe("actorDisplayName", () => {
  it("uses the linked member profile before the account", () => {
    expect(
      actorDisplayName({
        memberName: "Ama Boateng",
        name: "Account Holder",
        email: "account@example.com",
      }),
    ).toBe("Ama");
  });

  it("falls back to the account's first name", () => {
    expect(
      actorDisplayName({
        memberName: null,
        name: "Kwesi Appiah",
        email: "kwesi@example.com",
      }),
    ).toBe("Kwesi");
  });

  it("reaches for the email only when there is no name at all", () => {
    expect(
      actorDisplayName({
        memberName: null,
        name: null,
        email: "treasurer@example.com",
      }),
    ).toBe("treasurer@example.com");
    expect(
      actorDisplayName({ memberName: null, name: null, email: null }, "Staff"),
    ).toBe("Staff");
  });

  it("ignores an empty member name on the profile", () => {
    expect(
      actorDisplayName({
        memberName: "   ",
        name: "Yaa Asantewaa",
        email: "yaa@example.com",
      }),
    ).toBe("Yaa");
  });
});
