export const INCOME_CATEGORIES = [
  "Donations",
  "Offerings",
  "Fundraising",
  "Registration Fees",
  "Welfare Contributions",
  "Camp Contributions",
  "Special Contributions",
  "Sponsorships",
  "Class Collections",
  "Other Income",
] as const;

export const EXPENSE_CATEGORIES = [
  "Evangelism",
  "Transportation",
  "Printing",
  "Refreshments",
  "Equipment",
  "Welfare",
  "Utilities",
  "Administration",
  "Media",
  "Maintenance",
  "Events",
  "Other",
] as const;

export type IncomeCategory = (typeof INCOME_CATEGORIES)[number];
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const CLASSES = [
  "Millison",
  "Reuben",
  "Romina",
  "Jacob",
] as const;

export const CURRENCY_CODE = "GHS";
export const CURRENCY_LABEL = "Ghana Cedis (GHS)";

export const APP_NAME = "Steward";
export const MINISTRY_NAME = "Gethsemane Youth Ministry";

export const MINISTRY_POSITIONS = [
  "Administrator",
  "Class Leader",
  "Auditor",
  "Treasurer",
  "Finance Head",
  "Youth President",
  "Organizer",
  "Evangelism Coordinator",
  "Secretary",
  "Member",
] as const;

export type MinistryPosition = (typeof MINISTRY_POSITIONS)[number];

export const SUBMISSION_STATUSES = ["Draft", "Submitted", "Accepted", "Rejected"] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

export const RECEIPT_TYPES = [
  "Income",
  "Expense",
  "Monthly Dues",
  "Class Submission",
] as const;
export type ReceiptType = (typeof RECEIPT_TYPES)[number];

export const GENDERS = ["Male", "Female"] as const;
