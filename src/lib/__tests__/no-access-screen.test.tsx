/**
 * The No Access screen and the single state that shows it.
 *
 * An account that signs in before an Administrator links it has role "none";
 * every other role, the Administrator included, keeps the app. The screen
 * itself carries only the welcome — no account details, navigation or actions.
 *
 * Run with: bun test src/lib/__tests__/no-access-screen.test.tsx
 */

import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  NoAccessScreen,
  showsNoAccessScreen,
} from "../../components/no-access-screen";
import type { SystemRole } from "../roles";

const EVERY_ROLE: SystemRole[] = [
  "admin",
  "finance-head",
  "treasurer",
  "class-leader",
  "auditor",
  "ordinary",
  "none",
];

describe("showsNoAccessScreen", () => {
  it("shows it only to an account with no role", () => {
    expect(showsNoAccessScreen("none")).toBe(true);
    for (const role of EVERY_ROLE.filter((r) => r !== "none")) {
      expect(showsNoAccessScreen(role)).toBe(false);
    }
  });

  it("keeps the admin in the app", () => {
    const others = EVERY_ROLE.filter((role) => role !== "admin");
    // The admin is the one role that never sees the welcome screen.
    expect(showsNoAccessScreen("admin")).toBe(false);
    for (const role of others) {
      expect(showsNoAccessScreen(role)).toBe(role === "none");
    }
  });
});

describe("NoAccessScreen", () => {
  const html = renderToStaticMarkup(<NoAccessScreen />);

  it("leads with No Access", () => {
    expect(html).toContain(">No Access</h1>");
  });

  it("prints the verse and its reference exactly", () => {
    expect(html).toContain("“For we are labourers together with God.”");
    expect(html).toContain("1 Corinthians 3:9 (KJV)");
  });

  it("prints the welcome exactly", () => {
    expect(html).toContain("You are welcome here.");
    expect(html).toContain(
      "We look forward to having you serve and grow with us. Your access will be available once you are linked to the ministry.",
    );
  });

  it("offers no buttons, links or navigation", () => {
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("<nav");
  });
});
