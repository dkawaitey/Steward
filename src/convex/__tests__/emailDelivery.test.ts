/**
 * Email delivery log labels and Brevo event handling.
 *
 * Brevo accepting a message is not delivery: the log starts as "accepted" and
 * becomes delivered, delayed or failed only when Brevo's webhook reports the
 * real outcome. The action, summary and per-recipient lines are pinned here.
 */

import { describe, expect, it } from "bun:test";
import {
  emailDeliveryAction,
  emailEventOutcome,
  formatEmailDeliveryReason,
  normalizeMessageId,
  summariseEmailDelivery,
  type EmailDeliveryEntry,
} from "../emailDeliveryCore";

describe("email delivery log", () => {
  it("logs an accepted batch as awaiting the delivery report", () => {
    const entries: EmailDeliveryEntry[] = [
      {
        recipient: "Ama Mensah",
        email: "ama@example.com",
        status: "accepted",
        messageId: "abc@relay.example",
      },
    ];
    expect(summariseEmailDelivery(entries)).toEqual({
      delivered: 0,
      failed: 0,
      deferred: 0,
      accepted: 1,
      total: 1,
    });
    expect(emailDeliveryAction(entries)).toBe("EMAIL ACCEPTED");
    expect(formatEmailDeliveryReason("Weekly dues reminders", entries)).toBe(
      "Weekly dues reminders — 0 of 1 email(s) delivered, 1 awaiting delivery report.\nAma Mensah <ama@example.com> — accepted by Brevo — awaiting delivery report",
    );
  });

  it("shows true delivery once the webhook reports it", () => {
    const entries: EmailDeliveryEntry[] = [
      {
        recipient: "Ama Mensah",
        email: "ama@example.com",
        status: "delivered",
      },
    ];
    expect(emailDeliveryAction(entries)).toBe("EMAIL DELIVERED");
    expect(formatEmailDeliveryReason("Dues payment recorded", entries)).toBe(
      "Dues payment recorded — 1 of 1 email(s) delivered.\nAma Mensah <ama@example.com> — delivered",
    );
  });

  it("names the reason Brevo refused or delayed a message", () => {
    const entries: EmailDeliveryEntry[] = [
      { recipient: "Ama", email: "ama@example.com", status: "delivered" },
      {
        recipient: "Kofi",
        email: "kofi@example.com",
        status: "failed",
        error: "hard bounce — mailbox unavailable",
      },
      {
        recipient: "Yaw",
        email: "yaw@example.com",
        status: "deferred",
        error: "soft bounce — mailbox full",
      },
    ];
    expect(emailDeliveryAction(entries)).toBe("EMAIL PARTLY DELIVERED");
    expect(formatEmailDeliveryReason("Monthly report", entries)).toBe(
      "Monthly report — 1 of 3 email(s) delivered, 1 failed, 1 delayed.\nAma <ama@example.com> — delivered\nKofi <kofi@example.com> — failed: hard bounce — mailbox unavailable\nYaw <yaw@example.com> — delayed: soft bounce — mailbox full",
    );
  });

  it("marks a batch where every send failed", () => {
    const entries: EmailDeliveryEntry[] = [
      { recipient: "a@example.com", email: "a@example.com", status: "failed" },
    ];
    expect(emailDeliveryAction(entries)).toBe("EMAIL FAILED");
    expect(formatEmailDeliveryReason("Notice", entries)).toBe(
      "Notice — 0 of 1 email(s) delivered, 1 failed.\na@example.com — failed",
    );
  });
});

describe("Brevo event matching", () => {
  it("normalises message ids with or without angle brackets", () => {
    expect(normalizeMessageId("<2017.abc@relay.example>")).toBe(
      "2017.abc@relay.example",
    );
    expect(normalizeMessageId(" 2017.abc@relay.example ")).toBe(
      "2017.abc@relay.example",
    );
    expect(normalizeMessageId("")).toBeNull();
  });

  it("maps delivered, delayed and failed events", () => {
    expect(emailEventOutcome("delivered")).toEqual({
      status: "delivered",
      label: "delivered",
    });
    expect(emailEventOutcome("deferred")?.status).toBe("deferred");
    expect(emailEventOutcome("soft_bounce")?.status).toBe("deferred");
    expect(emailEventOutcome("hard_bounce")).toEqual({
      status: "failed",
      label: "hard bounce",
    });
    expect(emailEventOutcome("blocked")?.status).toBe("failed");
    expect(emailEventOutcome("opened")).toBeNull();
  });
});
