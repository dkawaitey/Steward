/**
 * Push delivery log labels.
 *
 * The audit trail is what a leader reads to answer "who actually got the
 * reminder?", so the device labels and the per-device lines are pinned here —
 * including the subscriptions recorded before the user agent was stored, which
 * fall back to the push service named by the endpoint.
 */

import { describe, expect, it } from "bun:test";
import {
  deviceLabel,
  formatDeliveryReason,
  pushServiceName,
  summariseDelivery,
  type DeliveryEntry,
} from "../pushCore";

const CHROME_ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const SAFARI_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const EDGE_WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0";
const SAMSUNG_ANDROID =
  "Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36";
const FIREFOX_LINUX =
  "Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0";

describe("deviceLabel", () => {
  it("names the browser and platform from the user agent", () => {
    expect(deviceLabel(CHROME_ANDROID)).toBe("Chrome · Android");
    expect(deviceLabel(SAFARI_IPHONE)).toBe("Safari · iPhone");
    expect(deviceLabel(EDGE_WINDOWS)).toBe("Edge · Windows");
    expect(deviceLabel(SAMSUNG_ANDROID)).toBe("Samsung Internet · Android");
    expect(deviceLabel(FIREFOX_LINUX)).toBe("Firefox · Linux");
  });

  it("falls back to the push service for rows saved without a user agent", () => {
    expect(
      deviceLabel(null, "https://fcm.googleapis.com/fcm/send/abc123"),
    ).toBe("Unrecognised device · Firebase (Chrome, Edge, Samsung)");
    expect(deviceLabel(undefined, "https://web.push.apple.com/xyz")).toBe(
      "Unrecognised device · Apple (Safari)",
    );
    expect(
      deviceLabel("", "https://updates.push.services.mozilla.com/wpush/v2/abc"),
    ).toBe("Unrecognised device · Mozilla (Firefox)");
  });

  it("does not pretend to recognise a non-browser user agent", () => {
    // A curl/node style agent must not be labelled "Chrome" off the endpoint.
    expect(
      deviceLabel("curl/8.5.0", "https://fcm.googleapis.com/fcm/send/abc"),
    ).toBe("Unrecognised device · Firebase (Chrome, Edge, Samsung)");
  });

  it("never throws on a malformed endpoint", () => {
    expect(deviceLabel(null, "not-a-url")).toBe(
      "Unrecognised device · unknown push service",
    );
    expect(deviceLabel(null, null)).toBe(
      "Unrecognised device · unknown push service",
    );
  });
});

describe("pushServiceName", () => {
  it("recognises the three push services browsers use", () => {
    expect(pushServiceName("https://fcm.googleapis.com/fcm/send/x")).toBe(
      "Firebase (Chrome, Edge, Samsung)",
    );
    expect(pushServiceName("https://web.push.apple.com/x")).toBe(
      "Apple (Safari)",
    );
    expect(
      pushServiceName("https://updates.push.services.mozilla.com/x"),
    ).toBe("Mozilla (Firefox)");
  });

  it("shows any other host as-is", () => {
    expect(pushServiceName("https://push.example.org/sub")).toBe(
      "push.example.org",
    );
  });
});

const entries: DeliveryEntry[] = [
  {
    memberName: "Ama Mensah",
    device: "Chrome · Android",
    endpoint: "https://fcm.googleapis.com/fcm/send/a",
    status: "delivered",
  },
  {
    memberName: "Kofi Boateng",
    device: "Safari · iPhone",
    endpoint: "https://web.push.apple.com/b",
    status: "failed",
    error: "HTTP 500: push service unavailable",
  },
  {
    memberName: "Yaw Owusu",
    device: "Firefox · Windows",
    endpoint: "https://updates.push.services.mozilla.com/c",
    status: "removed",
    error: "HTTP 410",
  },
];

describe("summariseDelivery", () => {
  it("counts each outcome", () => {
    expect(summariseDelivery(entries)).toEqual({
      delivered: 1,
      failed: 1,
      removed: 1,
      total: 3,
    });
  });

  it("handles an empty batch", () => {
    expect(summariseDelivery([])).toEqual({
      delivered: 0,
      failed: 0,
      removed: 0,
      total: 0,
    });
  });
});

describe("formatDeliveryReason", () => {
  const reason = formatDeliveryReason("2026-11 dues reminders (scheduled)", entries);

  it("leads with the source and the counts", () => {
    expect(reason.split("\n")[0]).toBe(
      "2026-11 dues reminders (scheduled) — 1 of 3 device(s) received it, 1 failed, 1 removed (the push service no longer recognises it).",
    );
  });

  it("names the member and the device on every line", () => {
    expect(reason).toContain("Ama Mensah — Chrome · Android — delivered");
    expect(reason).toContain(
      "Kofi Boateng — Safari · iPhone — failed: HTTP 500: push service unavailable",
    );
    expect(reason).toContain("Yaw Owusu — Firefox · Windows — removed");
  });

  it("names a member whose record had no name", () => {
    const [head] = formatDeliveryReason("Test", [
      {
        memberName: "",
        device: "Chrome · Android",
        endpoint: "https://fcm.googleapis.com/fcm/send/a",
        status: "delivered",
      },
    ]).split("\n");
    expect(head).toContain("1 of 1 device(s) received it.");
  });
});
