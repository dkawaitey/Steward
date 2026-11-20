import { cronJobs } from "convex/server";

import { internal } from "./_generated/api";

/**
 * Scheduled work for Steward.
 *
 * Dues reminders go out twice a week whether or not anybody has the app open:
 * Monday to open the payment week and Thursday to catch whoever hasn't paid
 * yet. 07:00 UTC is 07:00 in Accra — Ghana runs on GMT (UTC+0) all year, so
 * the ministry's local morning needs no offset.
 *
 * The job itself (`reminders.runWeeklyDuesReminders`) re-reads the ledger and
 * only contacts members who still owe for the current period, so a member who
 * pays on Monday is not reminded again on Thursday.
 *
 * The monthly financial report goes out on the 1st at 07:30 GMT, describing the
 * month that just ended: income, expenses, net, dues collection and the
 * confirmed class collections, with the month's transactions attached as CSV.
 * Both jobs read the deployment itself, so they run whether or not anyone has
 * the app open.
 */
const crons = cronJobs();

crons.weekly(
  "dues-reminders-monday",
  { dayOfWeek: "monday", hourUTC: 7, minuteUTC: 0 },
  internal.reminders.runWeeklyDuesReminders,
  {},
);

crons.weekly(
  "dues-reminders-thursday",
  { dayOfWeek: "thursday", hourUTC: 7, minuteUTC: 0 },
  internal.reminders.runWeeklyDuesReminders,
  {},
);

crons.monthly(
  "monthly-financial-report",
  { day: 1, hourUTC: 7, minuteUTC: 30 },
  internal.monthlyReports.runMonthlyReportEmail,
  {},
);

export default crons;
