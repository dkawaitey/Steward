/**
 * Email delivery log — the human-readable half.
 *
 * `brevoNode.ts` records what Brevo accepted at send time and Brevo's webhook
 * (`http.ts`) records what actually happened afterwards: delivered, delayed or
 * failed. These pure helpers shape those facts into the audit entry (action,
 * summary line and one line per recipient), mirroring the push delivery log in
 * `pushCore.ts`.
 *
 * Kept free of Convex imports so the rules are unit tested
 * (src/convex/__tests__/emailDelivery.test.ts).
 */

export type EmailDeliveryStatus =
  | "accepted"
  | "delivered"
  | "deferred"
  | "failed";

export interface EmailDeliveryEntry {
  /** Who the email was addressed to, as recorded at send time. */
  recipient: string;
  /** The address Brevo received. */
  email: string;
  status: EmailDeliveryStatus;
  /** Why Brevo refused or delayed it, for a failed or delayed send. */
  error?: string;
  /** Brevo's message id, used to match the delivery webhook. */
  messageId?: string;
}

export interface EmailDeliveryCounts {
  delivered: number;
  failed: number;
  deferred: number;
  accepted: number;
  total: number;
}

/** Brevo message ids arrive with or without angle brackets. */
export function normalizeMessageId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^<+/, "").replace(/>+$/, "").trim();
  return trimmed || null;
}

export interface EmailEventOutcome {
  status: "delivered" | "deferred" | "failed";
  /** Short label shown next to the outcome, e.g. "hard bounce". */
  label: string;
}

/**
 * Translate a Brevo webhook event into a delivery status, or null when the
 * event does not change delivery (opened, clicked, sent request).
 */
export function emailEventOutcome(event: string): EmailEventOutcome | null {
  switch (event.trim().toLowerCase()) {
    case "delivered":
      return { status: "delivered", label: "delivered" };
    case "deferred":
      return { status: "deferred", label: "deferred" };
    case "soft_bounce":
    case "softbounce":
      return { status: "deferred", label: "soft bounce" };
    case "hard_bounce":
    case "hardbounce":
      return { status: "failed", label: "hard bounce" };
    case "invalid_email":
    case "invalid":
      return { status: "failed", label: "invalid address" };
    case "blocked":
      return { status: "failed", label: "blocked" };
    case "spam":
      return { status: "failed", label: "marked as spam" };
    case "error":
      return { status: "failed", label: "error" };
    case "rejected":
      return { status: "failed", label: "rejected" };
    default:
      return null;
  }
}

/** Counts for the summary line and the audit entry's action. */
export function summariseEmailDelivery(
  entries: readonly EmailDeliveryEntry[],
): EmailDeliveryCounts {
  let delivered = 0;
  let failed = 0;
  let deferred = 0;
  let accepted = 0;
  for (const entry of entries) {
    if (entry.status === "delivered") delivered++;
    else if (entry.status === "failed") failed++;
    else if (entry.status === "deferred") deferred++;
    else accepted++;
  }
  return { delivered, failed, deferred, accepted, total: entries.length };
}

/** Audit action shown in the Delivery log column. */
export function emailDeliveryAction(
  entries: readonly EmailDeliveryEntry[],
): string {
  const c = summariseEmailDelivery(entries);
  if (c.total === 0) return "EMAIL ACCEPTED";
  if (c.delivered === c.total) return "EMAIL DELIVERED";
  if (c.delivered > 0) return "EMAIL PARTLY DELIVERED";
  if (c.failed > 0) return "EMAIL FAILED";
  if (c.deferred > 0) return "EMAIL DEFERRED";
  return "EMAIL ACCEPTED";
}

/** One line per recipient: who, which address, and what happened. */
export function formatEmailDeliveryReason(
  source: string,
  entries: readonly EmailDeliveryEntry[],
): string {
  const c = summariseEmailDelivery(entries);
  const summary =
    `${c.delivered} of ${c.total} email(s) delivered` +
    (c.failed > 0 ? `, ${c.failed} failed` : "") +
    (c.deferred > 0 ? `, ${c.deferred} delayed` : "") +
    (c.accepted > 0 ? `, ${c.accepted} awaiting delivery report` : "") +
    ".";
  const lines = entries.map((entry) => {
    const who =
      entry.recipient && entry.recipient !== entry.email
        ? `${entry.recipient} <${entry.email}>`
        : entry.email;
    const outcome =
      entry.status === "delivered"
        ? "delivered"
        : entry.status === "failed"
          ? `failed${entry.error ? `: ${entry.error}` : ""}`
          : entry.status === "deferred"
            ? `delayed${entry.error ? `: ${entry.error}` : ""}`
            : "accepted by Brevo — awaiting delivery report";
    return `${who} — ${outcome}`;
  });
  return [`${source} — ${summary}`, ...lines].join("\n");
}
