/**
 * Fixture for the monthly report tests.
 *
 * One month (August 2026) of records with every awkward case the report has to
 * handle, so the expected figures in the tests can be worked out by hand:
 *
 *   - a member who paid in full, one who part-paid, one who was excused,
 *     one who is inactive but paid anyway, and one in the recycle bin
 *   - a deleted transaction, a transaction from another month, a deleted
 *     payment and a payment from another month
 *   - an accepted, a pending and a rejected class submission
 *
 * (Named without a dash: Convex rejects module paths whose components contain
 * anything but alphanumerics, underscores or periods.)
 */

import type { MonthlyFiguresInput } from "../reportCore";

/** Millison's expected dues in the fixture (pesewas). */
export const MONTHLY_CLASS_FIXTURE_EXPECTED = 2000;

export const MONTHLY_FIXTURE: MonthlyFiguresInput = {
  period: "2026-08",
  dueAmount: 2000,
  transactions: [
    {
      type: "income",
      amount: 10000,
      date: "2026-08-02",
      category: "Donations",
      counterparty: "Ama Mensah",
      recordedBy: "Treasurer",
      notes: "",
      reference: "INC-0001",
      deletedAt: null,
    },
    {
      type: "income",
      amount: 5000,
      date: "2026-08-10",
      category: "Offerings",
      counterparty: "Sunday service",
      recordedBy: "Treasurer",
      notes: "",
      reference: "INC-0002",
      deletedAt: null,
    },
    {
      type: "expense",
      amount: 4000,
      date: "2026-08-15",
      category: "Events",
      counterparty: "Printers Ltd",
      recordedBy: "Treasurer",
      notes: "",
      reference: "EXP-0001",
      deletedAt: null,
    },
    {
      type: "income",
      amount: 9999,
      date: "2026-08-20",
      category: "Donations",
      counterparty: "Mistake",
      recordedBy: "Treasurer",
      notes: "",
      reference: "INC-0003",
      // Soft-deleted: corrected, so it must not appear in a report.
      deletedAt: 5,
    },
    {
      type: "income",
      amount: 7777,
      date: "2026-07-30",
      category: "Old Month",
      counterparty: "July",
      recordedBy: "Treasurer",
      notes: "",
      reference: "INC-0099",
      deletedAt: null,
    },
  ],
  members: [
    {
      id: "m1",
      name: "Ama Mensah",
      className: "Millison",
      membershipStatus: "active",
      email: "ama@example.com",
    },
    {
      id: "m2",
      name: "Kojo Boateng",
      className: "Millison",
      membershipStatus: "active",
    },
    {
      id: "m3",
      name: "Yaw Owusu",
      className: "Reuben",
      membershipStatus: "active",
    },
    {
      id: "m4",
      name: "Adjoa Sarpong",
      className: "Jacob",
      membershipStatus: "active",
    },
    {
      id: "m5",
      name: "Kwesi Danso",
      className: "Romina",
      membershipStatus: "inactive",
    },
    {
      id: "m6",
      name: "Nana Addo",
      className: "Millison",
      membershipStatus: "active",
      // In the recycle bin: no longer counted anywhere.
      deletedAt: 10,
    },
  ],
  payments: [
    { memberId: "m1", period: "2026-08", amountPaid: 2000, waived: false },
    { memberId: "m2", period: "2026-08", amountPaid: 0, waived: true },
    { memberId: "m3", period: "2026-08", amountPaid: 0, waived: true },
    { memberId: "m4", period: "2026-08", amountPaid: 500, waived: false },
    // Inactive, but the money was received.
    { memberId: "m5", period: "2026-08", amountPaid: 2000, waived: false },
    {
      memberId: "m4",
      period: "2026-08",
      amountPaid: 300,
      waived: false,
      deletedAt: 6,
    },
    { memberId: "m1", period: "2026-07", amountPaid: 2000, waived: false },
  ],
  submissions: [
    {
      className: "Millison",
      period: "2026-08",
      status: "Accepted",
      submittedAmount: 8000,
    },
    { className: "Reuben", period: "2026-08", status: "Submitted" },
    { className: "Jacob", period: "2026-08", status: "Rejected" },
    {
      className: "Romina",
      period: "2026-07",
      status: "Accepted",
      submittedAmount: 1000,
    },
  ],
};
