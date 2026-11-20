/**
 * Brevo delivery helpers.
 *
 * The phone normaliser matters most: a wrong country code sends a member's
 * dues reminder to a stranger, so the accepted formats are pinned here.
 */

import { describe, expect, it } from "bun:test";
import {
  MAX_SMS_LENGTH,
  clampSms,
  normalizePhone,
  sanitizeSmsSender,
} from "../brevoNode";

describe("normalizePhone", () => {
  it("expands Ghanaian local formats to E.164", () => {
    expect(normalizePhone("0244123456")).toBe("+233244123456");
    expect(normalizePhone("244123456")).toBe("+233244123456");
  });

  it("keeps numbers that already carry a country code", () => {
    expect(normalizePhone("+233 24 412 3456")).toBe("+233244123456");
    expect(normalizePhone("00233244123456")).toBe("+233244123456");
    // Foreign number without the "+".
    expect(normalizePhone("447700900123")).toBe("+447700900123");
  });

  it("returns null rather than guessing", () => {
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone("   ")).toBeNull();
    expect(normalizePhone(null)).toBeNull();
    expect(normalizePhone(undefined)).toBeNull();
    expect(normalizePhone("12345")).toBeNull();
    // 10 digits that are not a Ghanaian local number (no leading zero).
    expect(normalizePhone("2441234567")).toBeNull();
  });
});

describe("sanitizeSmsSender", () => {
  it("strips characters Brevo rejects and caps at 11", () => {
    expect(sanitizeSmsSender("Youth Ministry")).toBe("YouthMinist");
    expect(sanitizeSmsSender("Steward")).toBe("Steward");
  });

  it("falls back when nothing usable is configured", () => {
    expect(sanitizeSmsSender("")).toBe("Steward");
    expect(sanitizeSmsSender(undefined)).toBe("Steward");
    expect(sanitizeSmsSender("  ---  ")).toBe("Steward");
  });
});

describe("clampSms", () => {
  it("leaves short messages untouched", () => {
    expect(clampSms("Short reminder.")).toBe("Short reminder.");
  });

  it("collapses whitespace and truncates long messages", () => {
    const long = `Heading\n\n${"word ".repeat(120)}`;
    const clamped = clampSms(long);
    expect(clamped.length <= MAX_SMS_LENGTH).toBe(true);
    expect(clamped.endsWith("…")).toBe(true);
  });
});
