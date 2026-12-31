/**
 * Email delivery log — the human-readable half.
 *
 * `brevoNode.ts` knows which recipient Brevo accepted and which failed, but a
 * scheduled action can only report through the audit trail. These pure helpers
 * shape that result into the audit entry (action, summary line and one line
 * per recipient), mirroring the push delivery log in `pushCore.ts`.
 *
 * Kept free of Convex imports so the rules are unit tested
 * (src/convex/__tests__/emailDelivery.test.ts).
 */

export type EmailDeliveryStatus = "delivered" | "failed";

export interface EmailDeliveryEntry {
  /** Who the email was addressed to, as recorded at send time. */
  recipient: string;
  /** The address Brevo received. */
  email: string;
  status: EmailDeliveryStatus;
  /** Why Brevo refused it, for a failed send. */
  error?: string;
}

export interface EmailDeliveryCounts {
  sent: number;
  failed: number;
  total: number;
}

/** Counts for the summary line and the audit entry's action. */
export function summariseEmailDelivery(
  entries: readonly EmailDeliveryEntry[],
): EmailDeliveryCounts {
  let sent = 0;
  let failed = 0;
  for (const entry of entries) {
    if (entry.status === "delivered") sent++;
    else failed++;
  }
  return { sent, failed, total: entries.length };
}

/** Audit action shown in the Delivery log column. */
export function emailDeliveryAction(
  entries: readonly EmailDeliveryEntry[],
): string {
  const counts = summariseEmailDelivery(entries);
  if (counts.failed === 0) return "EMAIL DELIVERED";
  if (counts.sent === 0) return "EMAIL FAILED";
  return "EMAIL PARTLY DELIVERED";
}

/** One line per recipient: who, which address, and what happened. */
export function formatEmailDeliveryReason(
  source: string,
  entries: readonly EmailDeliveryEntry[],
): string {
  const counts = summariseEmailDelivery(entries);
  const summary =
    `${counts.sent} of ${counts.total} email(s) accepted by Brevo` +
    (counts.failed > 0 ? `, ${counts.failed} failed` : "") +
    ".";
  const lines = entries.map((entry) => {
    const who =
      entry.recipient && entry.recipient !== entry.email
        ? `${entry.recipient} <${entry.email}>`
        : entry.email;
    const outcome =
      entry.status === "delivered"
        ? "delivered"
        : `failed${entry.error ? `: ${entry.error}` : ""}`;
    return `${who} — ${outcome}`;
  });
  return [`${source} — ${summary}`, ...lines].join("\n");
}
