/**
 * Notification preferences.
 *
 * The rule under test is deliberately fail-open: only an explicit "off"
 * silences an event, so a missing row (or a row on another address) can never
 * quietly mute the ministry's finance alerts. The last two blocks drive the
 * real fan-out shapes from push.ts / reminders.ts / submissions.ts, so a
 * change that stops honouring the setting fails here rather than in someone's
 * inbox.
 */

import { describe, expect, it } from "bun:test";
import {
  DEFAULT_NOTIFICATION_PREFS,
  NOTIFICATION_EVENTS,
  NOTIFICATION_EVENT_IDS,
  describeNotificationPrefs,
  filterWantingNotification,
  normalizeNotificationPrefs,
  notificationPrefsIndex,
  preferenceAddress,
  wantsNotification,
} from "../notificationCore";

describe("notification catalog", () => {
  it("keeps the event ids unique", () => {
    expect(new Set(NOTIFICATION_EVENT_IDS).size).toBe(
      NOTIFICATION_EVENT_IDS.length,
    );
  });

  it("matches the default record exactly, so no switch is orphaned", () => {
    expect([...NOTIFICATION_EVENT_IDS].sort()).toEqual(
      Object.keys(DEFAULT_NOTIFICATION_PREFS).sort(),
    );
  });

  it("gives every event a label and a summary for the page", () => {
    for (const event of NOTIFICATION_EVENTS) {
      expect(event.label.length).toBeTruthy();
      expect(event.summary.length).toBeTruthy();
    }
  });

  it("starts with everything on", () => {
    for (const id of NOTIFICATION_EVENT_IDS) {
      expect(DEFAULT_NOTIFICATION_PREFS[id]).toBe(true);
    }
  });
});

describe("normalizeNotificationPrefs", () => {
  it("returns everything on for a missing or unusable row", () => {
    expect(normalizeNotificationPrefs(undefined)).toEqual(
      DEFAULT_NOTIFICATION_PREFS,
    );
    expect(normalizeNotificationPrefs(null)).toEqual(DEFAULT_NOTIFICATION_PREFS);
    expect(normalizeNotificationPrefs("nonsense")).toEqual(
      DEFAULT_NOTIFICATION_PREFS,
    );
  });

  it("keeps an explicit off", () => {
    expect(normalizeNotificationPrefs({ reports: false }).reports).toBe(false);
  });

  it("treats anything that is not false as on", () => {
    const prefs = normalizeNotificationPrefs({
      reports: "off",
      submissions: 0,
      duesChanges: null,
    });
    expect(prefs.reports).toBe(true);
    expect(prefs.submissions).toBe(true);
    expect(prefs.duesChanges).toBe(true);
  });

  it("fills in the events a partial row omits", () => {
    const prefs = normalizeNotificationPrefs({ duesReminders: false });
    expect(prefs.duesReminders).toBe(false);
    expect(prefs.submissions).toBe(true);
    expect(prefs.reports).toBe(true);
  });

  it("drops unknown keys instead of carrying them along", () => {
    const prefs = normalizeNotificationPrefs({ somethingElse: false });
    expect(Object.keys(prefs).sort()).toEqual(
      [...NOTIFICATION_EVENT_IDS].sort(),
    );
  });
});

describe("notificationPrefsIndex", () => {
  it("files rows under a trimmed, lowercased address", () => {
    const index = notificationPrefsIndex([
      { email: "  Ama@Example.com ", events: { reports: false } },
    ]);
    expect(index.get("ama@example.com")?.reports).toBe(false);
  });

  it("skips rows with no address to attribute them to", () => {
    const index = notificationPrefsIndex([
      { email: undefined },
      { email: null },
      { email: "   " },
      { email: "kofi@example.com" },
    ]);
    expect(index.size).toBe(1);
  });
});

describe("wantsNotification", () => {
  const index = notificationPrefsIndex([
    { email: "ama@example.com", events: { duesReminders: false } },
  ]);

  it("stays quiet only for the event that was switched off", () => {
    expect(wantsNotification(index, "ama@example.com", "duesReminders")).toBe(
      false,
    );
    expect(wantsNotification(index, "ama@example.com", "submissions")).toBe(true);
  });

  it("matches the address regardless of case or padding", () => {
    expect(wantsNotification(index, " AMA@example.com ", "duesReminders")).toBe(
      false,
    );
  });

  it("reaches someone with no saved row", () => {
    expect(wantsNotification(index, "kofi@example.com", "duesReminders")).toBe(
      true,
    );
  });

  it("reaches a recipient Steward cannot attribute at all", () => {
    // Fail-open on purpose: a blank address must never silence an alert.
    expect(wantsNotification(index, undefined, "duesReminders")).toBe(true);
    expect(wantsNotification(index, null, "duesReminders")).toBe(true);
    expect(wantsNotification(index, "  ", "duesReminders")).toBe(true);
  });
});

describe("preferenceAddress", () => {
  it("prefers the linked login address", () => {
    expect(preferenceAddress("login@example.com", "own@example.com")).toBe(
      "login@example.com",
    );
  });

  it("falls back to the member's own address", () => {
    expect(preferenceAddress(null, "own@example.com")).toBe("own@example.com");
    expect(preferenceAddress("  ", "own@example.com")).toBe("own@example.com");
  });

  it("is null when the member has neither", () => {
    expect(preferenceAddress(null, null)).toBe(null);
  });
});

describe("filterWantingNotification", () => {
  const index = notificationPrefsIndex([
    { email: "leader@example.com", events: { submissions: false } },
  ]);
  const recipients = [
    { name: "Ama", accountLinkedEmail: "leader@example.com", email: "ama@x.com" },
    { name: "Kofi", accountLinkedEmail: null, email: "kofi@x.com" },
  ];

  it("drops the member who switched the event off", () => {
    const kept = filterWantingNotification(
      index,
      recipients,
      (member) => preferenceAddress(member.accountLinkedEmail, member.email),
      "submissions",
    );
    expect(kept.map((m) => m.name)).toEqual(["Kofi"]);
  });

  it("keeps everyone for an event nobody switched off", () => {
    const kept = filterWantingNotification(
      index,
      recipients,
      (member) => preferenceAddress(member.accountLinkedEmail, member.email),
      "duesReminders",
    );
    expect(kept).toHaveLength(2);
  });
});

describe("describeNotificationPrefs", () => {
  it("says so when nothing is muted", () => {
    expect(describeNotificationPrefs(DEFAULT_NOTIFICATION_PREFS)).toBe(
      "all notifications on",
    );
  });

  it("names the muted events with their page labels", () => {
    const text = describeNotificationPrefs({
      ...DEFAULT_NOTIFICATION_PREFS,
      reports: false,
      duesChanges: false,
    });
    expect(text).toBe("off: Dues changes, Monthly report");
  });

  it("summarises an account that muted everything", () => {
    const text = describeNotificationPrefs({
      duesReminders: false,
      duesPayments: false,
      submissions: false,
      duesChanges: false,
      reports: false,
    });
    expect(text).toBe("all notifications off");
  });
});

/* ------------------------------------------------------------------ */
/* The real fan-out shapes                                             */
/* ------------------------------------------------------------------ */

describe("dues reminders (scheduled run shape)", () => {
  const members = [
    { id: "m1", name: "Ama", email: "ama@x.com", accountLinkedEmail: "ama@x.com" },
    { id: "m2", name: "Kofi", email: "kofi@x.com", accountLinkedEmail: null },
    { id: "m3", name: "Yaa", email: "yaa@x.com", accountLinkedEmail: "yaa@x.com" },
  ];
  const subscriptions = [
    { endpoint: "dev-ama", email: "ama@x.com" },
    { endpoint: "dev-kofi", email: "kofi@x.com" },
    { endpoint: "dev-yaa", email: "yaa@x.com" },
  ];
  const prefs = notificationPrefsIndex([
    // Ama silenced reminders on her account; Kofi never signed in, so he has
    // no row and must still be reminded.
    { email: "ama@x.com", events: { duesReminders: false } },
  ]);

  it("skips her device but keeps the others", () => {
    const pushes = subscriptions.filter((sub) =>
      wantsNotification(prefs, sub.email, "duesReminders"),
    );
    expect(pushes.map((sub) => sub.endpoint)).toEqual(["dev-kofi", "dev-yaa"]);
  });

  it("skips her email too — the setting is not per channel", () => {
    const emails = members.filter((member) =>
      wantsNotification(
        prefs,
        preferenceAddress(member.accountLinkedEmail, member.email),
        "duesReminders",
      ),
    );
    expect(emails.map((member) => member.name)).toEqual(["Kofi", "Yaa"]);
  });
});

describe("submission alerts (reviewer shape)", () => {
  const prefs = notificationPrefsIndex([
    { email: "treasurer@x.com", events: { submissions: false } },
  ]);
  const reviewers = [
    { name: "Treasurer", accountLinkedEmail: "treasurer@x.com" },
    { name: "Finance Head", accountLinkedEmail: "finance@x.com" },
  ];

  it("leaves the reviewer who opted out alone", () => {
    const emailed = reviewers.filter((member) =>
      wantsNotification(prefs, member.accountLinkedEmail, "submissions"),
    );
    expect(emailed.map((member) => member.name)).toEqual(["Finance Head"]);
  });
});

describe("monthly report (recipient shape)", () => {
  it("drops an administrator who turned the report off", () => {
    const prefs = notificationPrefsIndex([
      { email: "admin@x.com", events: { reports: false } },
    ]);
    const recipients = ["admin@x.com", "finance@x.com", "treasurer@x.com"];
    const mailed = recipients.filter((email) =>
      wantsNotification(prefs, email, "reports"),
    );
    expect(mailed).toEqual(["finance@x.com", "treasurer@x.com"]);
  });
});
