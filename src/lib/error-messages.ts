import { toast } from "sonner";

import { api } from "@/convex/_generated/api";
import { convex } from "./convex-client";

/**
 * What a user sees when something fails.
 *
 * The app never shows a backend reason, a stack trace or a transport message on
 * screen. Every failure is answered with one of three short, reassuring
 * messages, picked at random so the same verse does not greet every mistake.
 * The real reason is written to the Error Log (the audit trail) and to the
 * monitoring endpoint, where an Administrator can recover it.
 *
 * Validation guidance ("Enter a valid amount") is NOT an error: it tells the
 * user which field to fix and is shown as written by the form.
 */
export interface ErrorNotice {
  title: string;
  description: string;
}

export const ERROR_NOTICES: readonly ErrorNotice[] = [
  {
    title: "“The race is not to the swift…” — Ecclesiastes 9:11",
    description: "Something seems to have gone wrong. Please try again.",
  },
  {
    title: "“Though he fall, he shall not be utterly cast down.” — Psalm 37:24",
    description: "We encountered a little setback. Please try again.",
  },
  {
    title: "“Be still, and know that I am God.” — Psalm 46:10",
    description: "Take a moment, then try again.",
  },
];

/** A fresh verse for the failure the user is looking at right now. */
export function errorNotice(): ErrorNotice {
  return ERROR_NOTICES[Math.floor(Math.random() * ERROR_NOTICES.length)];
}

/** The message the interface should show instead of an error's own text. */
export function errorNoticeText(): string {
  const notice = errorNotice();
  return `${notice.title} ${notice.description}`;
}

function stackOf(value: unknown): string {
  return value instanceof Error && value.stack ? value.stack : "";
}

/**
 * The detail an administrator needs, whatever shape the failure arrived in.
 * Convex puts a thrown `ConvexError` message on `.data`, not `.message`.
 */
export function errorDetail(value: unknown, fallback = "Unknown error"): string {
  if (typeof value === "string") return value.trim() || fallback;
  if (value && typeof value === "object") {
    const data = (value as { data?: unknown }).data;
    if (typeof data === "string" && data.trim()) return data;
    if (data && typeof data === "object") {
      try {
        return JSON.stringify(data);
      } catch {
        /* fall through */
      }
    }
  }
  if (value instanceof Error) return value.message.trim() || fallback;
  if (value == null) return fallback;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * Repeated failures (a poll retrying every few seconds, a reconnect loop) must
 * not fill the Error Log with the same line. One report per context per 30s.
 */
const REPORT_INTERVAL_MS = 30_000;
const lastReported = new Map<string, number>();

function shouldReport(context: string): boolean {
  const now = Date.now();
  const last = lastReported.get(context) ?? 0;
  if (now - last < REPORT_INTERVAL_MS) return false;
  lastReported.set(context, now);
  return true;
}

/** Best-effort copy to the deployment's monitoring endpoint. */
function reportToMonitoring(
  context: string,
  message: string,
  stack: string,
): void {
  const appId = import.meta.env.VITE_VLY_APP_ID;
  const monitoringUrl = import.meta.env.VITE_VLY_MONITORING_URL;
  if (!appId || !monitoringUrl) return;

  void fetch(monitoringUrl, {
    method: "POST",
    body: JSON.stringify({
      error: `[${context}] ${message}`,
      stackTrace: stack,
      url: window.location.href,
      projectSemanticIdentifier: appId,
    }),
  }).catch(() => {
    /* monitoring is optional — never let it cause another error */
  });
}

/**
 * Record a failure where an Administrator can find it: the Error Log (audit
 * trail) plus the monitoring endpoint. Never throws and never surfaces the
 * reason to the person who hit it.
 */
export function logFailure(context: string, error: unknown): void {
  const message = errorDetail(error);
  const stack = stackOf(error);

  // The console copy keeps the detail recoverable even when the network (the
  // very thing that may have failed) is down.
  console.error(`[steward] ${context}:`, error);

  if (!shouldReport(context)) return;
  reportToMonitoring(context, message, stack);

  try {
    void convex
      .mutation(api.errors.report, {
        context,
        message: message.slice(0, 2000),
        stack: stack.slice(0, 4000) || undefined,
      })
      .catch(() => {
        /* signed out, offline, or the deployment is unreachable */
      });
  } catch {
    /* never let logging a failure raise another one */
  }
}

/** Show the rotating verse for a failure, without reporting it. */
export function showErrorNotice(): void {
  const notice = errorNotice();
  toast.error(notice.title, { description: notice.description });
}

/**
 * The standard failure toast: verse + reassurance on screen, real reason to the
 * Error Log. `context` names the action (e.g. "Saving a member").
 */
export function toastFailure(error: unknown, context: string): void {
  showErrorNotice();
  logFailure(context, error);
}
