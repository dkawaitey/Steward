/**
 * Email delivery log labels.
 *
 * The audit trail answers "did that email reach the member?", so the action,
 * summary line and per-recipient lines are pinned here.
 */

import { describe, expect, it } from "bun:test";
import {
  emailDeliveryAction,
  formatEmailDeliveryReason,
  summariseEmailDelivery,
  type EmailDeliveryEntry,
} from "../emailDeliveryCore";

describe("email delivery log", () => {
  it("summarises a clean batch as delivered", () => {
    const entries: EmailDeliveryEntry[] = [
      { recipient: "Ama Mensah", email: "ama@example.com", status: "delivered" },
    ];
    expect(summariseEmailDelivery(entries)).toEqual({
      sent: 1,
      failed: 0,
      total: 1,
    });
    expect(emailDeliveryAction(entries)).toBe("EMAIL DELIVERED");
    expect(formatEmailDeliveryReason("Weekly dues reminders", entries)).toBe(
      "Weekly dues reminders — 1 of 1 email(s) accepted by Brevo.\nAma Mensah <ama@example.com> — delivered",
    );
  });

  it("names the reason Brevo refused a message", () => {
    const entries: EmailDeliveryEntry[] = [
      { recipient: "Ama", email: "ama@example.com", status: "delivered" },
      {
        recipient: "Kofi",
        email: "kofi@example.com",
        status: "failed",
        error: "HTTP 401",
      },
    ];
    expect(emailDeliveryAction(entries)).toBe("EMAIL PARTLY DELIVERED");
    expect(formatEmailDeliveryReason("Monthly report", entries)).toBe(
      "Monthly report — 1 of 2 email(s) accepted by Brevo, 1 failed.\nAma <ama@example.com> — delivered\nKofi <kofi@example.com> — failed: HTTP 401",
    );
  });

  it("marks a batch where every send failed", () => {
    const entries: EmailDeliveryEntry[] = [
      { recipient: "a@example.com", email: "a@example.com", status: "failed" },
    ];
    expect(emailDeliveryAction(entries)).toBe("EMAIL FAILED");
    expect(formatEmailDeliveryReason("Notice", entries)).toBe(
      "Notice — 0 of 1 email(s) accepted by Brevo, 1 failed.\na@example.com — failed",
    );
  });
});
