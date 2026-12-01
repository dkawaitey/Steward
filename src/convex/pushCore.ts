/**
 * Push delivery bookkeeping — the human-readable half.
 *
 * `pushNode.ts` knows which device accepted a notification and which failed,
 * but a scheduled action can only report through the audit trail. These pure
 * helpers turn a device's user agent and endpoint into a short label a leader
 * can recognise ("Chrome · Android", "Safari · iPhone") and shape the delivery
 * result into the audit entry's reason text.
 *
 * Kept free of Convex imports so the parsing and formatting rules are unit
 * tested (src/convex/__tests__/pushDelivery.test.ts).
 */

export type DeliveryStatus = "delivered" | "failed" | "removed";

export interface DeliveryEntry {
  /** The member the device belongs to, as recorded at send time. */
  memberName: string;
  /** e.g. "Chrome · Android". */
  device: string;
  endpoint: string;
  status: DeliveryStatus;
  /** Why the push service refused it, for a failed send. */
  error?: string;
}

export interface DeliveryCounts {
  delivered: number;
  failed: number;
  removed: number;
  total: number;
}

/** What host a subscription's endpoint belongs to, in plain words. */
export function pushServiceName(endpoint?: string | null): string {
  const value = (endpoint ?? "").trim();
  if (!value) return "unknown push service";
  let host = "";
  try {
    host = new URL(value).hostname.toLowerCase();
  } catch {
    return "unknown push service";
  }
  if (host.endsWith("googleapis.com")) return "Firebase (Chrome, Edge, Samsung)";
  if (host.endsWith("push.apple.com")) return "Apple (Safari)";
  if (host.endsWith("mozilla.com") || host.endsWith("mozilla.org")) {
    return "Mozilla (Firefox)";
  }
  if (host.endsWith("windows.com")) return "Microsoft";
  return host;
}

function detectBrowser(ua: string): string | null {
  if (/EdgA?\//.test(ua)) return "Edge";
  if (/OPR\/|Opera/.test(ua)) return "Opera";
  if (/SamsungBrowser\//.test(ua)) return "Samsung Internet";
  if (/CriOS\/|Chrome\//.test(ua)) return "Chrome";
  if (/FxiOS\/|Firefox\//.test(ua)) return "Firefox";
  if (/Safari\//.test(ua)) return "Safari";
  return null;
}

function detectPlatform(ua: string): string | null {
  if (/Android/.test(ua)) return "Android";
  if (/iPhone|iPod/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Windows/.test(ua)) return "Windows";
  if (/Macintosh|Mac OS X/.test(ua)) return "Mac";
  if (/CrOS/.test(ua)) return "Chromebook";
  if (/Linux/.test(ua)) return "Linux";
  return null;
}

/**
 * A device label for the log: the browser and platform when the subscription
 * recorded a user agent, otherwise the push service its endpoint belongs to.
 * Rows created before the user agent was stored land in the second case.
 */
export function deviceLabel(
  userAgent?: string | null,
  endpoint?: string | null,
): string {
  const ua = (userAgent ?? "").trim();
  if (ua) {
    const browser = detectBrowser(ua);
    const platform = detectPlatform(ua);
    const parts = [browser, platform].filter(Boolean);
    if (parts.length > 0) return parts.join(" · ");
  }
  return `Unrecognised device · ${pushServiceName(endpoint)}`;
}

/** Counts for the summary line and for the resend button's label. */
export function summariseDelivery(
  entries: readonly DeliveryEntry[],
): DeliveryCounts {
  let delivered = 0;
  let failed = 0;
  let removed = 0;
  for (const entry of entries) {
    if (entry.status === "delivered") delivered++;
    else if (entry.status === "removed") removed++;
    else failed++;
  }
  return { delivered, failed, removed, total: entries.length };
}

/** One line per device: who, which device, and what happened. */
export function formatDeliveryReason(
  source: string,
  entries: readonly DeliveryEntry[],
): string {
  const counts = summariseDelivery(entries);
  const summary =
    `${counts.delivered} of ${counts.total} device(s) received it` +
    (counts.failed > 0 ? `, ${counts.failed} failed` : "") +
    (counts.removed > 0
      ? `, ${counts.removed} removed (the push service no longer recognises it)`
      : "") +
    ".";
  const lines = entries.map((entry) => {
    const outcome =
      entry.status === "delivered"
        ? "delivered"
        : entry.status === "removed"
          ? "removed"
          : `failed${entry.error ? `: ${entry.error}` : ""}`;
    return `${entry.memberName || "Unknown member"} — ${entry.device} — ${outcome}`;
  });
  return [`${source} — ${summary}`, ...lines].join("\n");
}
