import { format } from "date-fns";

/**
 * The audit collection is schemaless, so a row written by an older client can
 * arrive with a missing, null or non-numeric `timestamp`. `format(new Date(…))`
 * throws on an invalid date and would take the whole log page down with it;
 * these helpers degrade to a placeholder instead.
 */
export function auditTime(value: unknown): number | null {
  const millis =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? new Date(value).getTime()
        : Number.NaN;
  return Number.isFinite(millis) ? millis : null;
}

export function formatAuditTime(value: unknown, pattern: string): string {
  const millis = auditTime(value);
  return millis === null ? "Unknown time" : format(new Date(millis), pattern);
}

/** Sort newest first, tolerating rows whose timestamp cannot be read. */
export function byNewestAuditFirst(
  a: { timestamp?: unknown },
  b: { timestamp?: unknown },
): number {
  return (auditTime(b.timestamp) ?? 0) - (auditTime(a.timestamp) ?? 0);
}
