/**
 * Notification preferences — the one place that defines what a Steward user
 * can be notified about, and how a stored preference is read back.
 *
 * Pure module: it imports nothing from Convex, so the same catalog drives the
 * Notifications page (what the switches are called) and every delivery path
 * (whether a recipient wants that event at all). Nothing here touches the
 * database — callers pass rows in and get decisions out, which keeps the
 * rule testable without a deployment.
 *
 * The rule is fail-open on purpose: a person with no saved preference row, or
 * no address to attribute the row to, receives everything. Only an explicit
 * "off" silences an event, so a missing row can never quietly mute the
 * ministry's finance alerts.
 */

export const NOTIFICATION_EVENTS = [
  {
    id: "duesReminders",
    label: "Dues reminders",
    summary: "Outstanding balances, including the automatic Monday and Thursday run.",
  },
  {
    id: "duesPayments",
    label: "Dues receipts",
    summary: "A payment your class leader records for you, with the amount and receipt.",
  },
  {
    id: "submissions",
    label: "Class submissions",
    summary: "A class collection is submitted, confirmed or rejected.",
  },
  {
    id: "duesChanges",
    label: "Dues changes",
    summary: "The monthly dues amount or payment instructions change.",
  },
  {
    id: "reports",
    label: "Monthly report",
    summary: "The ministry's financial report for the month just ended.",
  },
] as const;

export type NotificationEventId = (typeof NOTIFICATION_EVENTS)[number]["id"];

export type NotificationPrefs = Record<NotificationEventId, boolean>;

export const NOTIFICATION_EVENT_IDS: NotificationEventId[] =
  NOTIFICATION_EVENTS.map((event) => event.id);

/** Everything on until the user turns something off. */
export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  duesReminders: true,
  duesPayments: true,
  submissions: true,
  duesChanges: true,
  reports: true,
};

export function notificationEventLabel(id: NotificationEventId): string {
  return (
    NOTIFICATION_EVENTS.find((event) => event.id === id)?.label ?? id
  );
}

/**
 * Coerce stored (or client-supplied) preferences into a complete record.
 * Unknown keys are dropped and anything that is not `false` counts as on, so
 * a partial or corrupt row degrades to the default rather than crashing a
 * delivery job.
 */
export function normalizeNotificationPrefs(input: unknown): NotificationPrefs {
  const source =
    input && typeof input === "object"
      ? (input as Record<string, unknown>)
      : {};
  const prefs = { ...DEFAULT_NOTIFICATION_PREFS };
  for (const id of NOTIFICATION_EVENT_IDS) {
    if (source[id] === false) prefs[id] = false;
  }
  return prefs;
}

/** A preferences row as stored in the `notificationPrefs` table. */
export interface NotificationPrefsRow {
  email?: string | null;
  events?: unknown;
}

/**
 * Index stored rows by lowercased address. Delivery code loads every row once
 * and asks per recipient, so a fan-out never queries in a loop.
 */
export function notificationPrefsIndex(
  rows: NotificationPrefsRow[],
): Map<string, NotificationPrefs> {
  const index = new Map<string, NotificationPrefs>();
  for (const row of rows) {
    const email = row.email?.trim().toLowerCase();
    if (!email) continue;
    index.set(email, normalizeNotificationPrefs(row.events));
  }
  return index;
}

/**
 * Whether an address should be told about an event.
 *
 * No address or no saved row → yes (see the fail-open note above). A row whose
 * address case differs still matches, because logins are matched the same way
 * everywhere else in the app.
 */
export function wantsNotification(
  index: Map<string, NotificationPrefs>,
  email: string | null | undefined,
  event: NotificationEventId,
): boolean {
  const address = email?.trim().toLowerCase();
  if (!address) return true;
  const prefs = index.get(address);
  if (!prefs) return true;
  return prefs[event];
}

/**
 * The address a person's preferences are filed under: their linked login
 * address when they have one, otherwise the address on their member record.
 * Mirrors how every other part of the app decides who a member is.
 */
export function preferenceAddress(
  loginEmail?: string | null,
  ownEmail?: string | null,
): string | null {
  return loginEmail?.trim() || ownEmail?.trim() || null;
}

/** Filter a recipient list down to the people who want an event. */
export function filterWantingNotification<T>(
  index: Map<string, NotificationPrefs>,
  recipients: T[],
  addressOf: (recipient: T) => string | null | undefined,
  event: NotificationEventId,
): T[] {
  return recipients.filter((recipient) =>
    wantsNotification(index, addressOf(recipient), event),
  );
}

/** Human summary for the audit log, e.g. "all on" or "off: Monthly report". */
export function describeNotificationPrefs(prefs: NotificationPrefs): string {
  const off = NOTIFICATION_EVENT_IDS.filter((id) => !prefs[id]).map(
    notificationEventLabel,
  );
  if (off.length === 0) return "all notifications on";
  if (off.length === NOTIFICATION_EVENT_IDS.length) return "all notifications off";
  return `off: ${off.join(", ")}`;
}
