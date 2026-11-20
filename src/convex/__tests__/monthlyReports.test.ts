/**
 * Monthly report figures, CSV and email.
 *
 * The report goes out unattended on the 1st, so the arithmetic is the thing
 * worth pinning down: which month it covers, which records count, and that a
 * figure can never be quoted from a deleted or out-of-month record.
 */

import { describe, expect, it } from "bun:test";
import {
  MONTHLY_CLASS_FIXTURE_EXPECTED,
  MONTHLY_FIXTURE,
} from "./monthlyReportFixture";
import {
  buildMonthlyFigures,
  buildMonthlyReportCsv,
  csvCell,
  isInPeriod,
  monthBounds,
  periodName,
  previousPeriod,
} from "../reportCore";
import { reportAttachmentName } from "../monthlyReports";
import { renderMonthlyReportEmail } from "../emailTemplates";
import { senderName } from "../brevoNode";

const figures = () => buildMonthlyFigures(MONTHLY_FIXTURE);

describe("previousPeriod", () => {
  it("covers the month that just ended", () => {
    // 1 September → August's report.
    expect(previousPeriod(Date.UTC(2026, 8, 1, 7, 30))).toBe("2026-08");
  });

  it("rolls back across a year boundary", () => {
    expect(previousPeriod(Date.UTC(2026, 0, 1))).toBe("2025-12");
  });

  it("is stable anywhere in the month", () => {
    const start = previousPeriod(Date.UTC(2026, 8, 1));
    const end = previousPeriod(Date.UTC(2026, 8, 30, 23, 59));
    expect(start).toBe(end);
  });
});

describe("monthBounds", () => {
  it("uses the real last day, so February is not over-run", () => {
    expect(monthBounds("2026-02")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(monthBounds("2024-02").to).toBe("2024-02-29");
  });

  it("handles a 31-day month", () => {
    expect(monthBounds("2026-08").to).toBe("2026-08-31");
  });
});

describe("isInPeriod", () => {
  it("matches only the ISO date's own month", () => {
    expect(isInPeriod("2026-08-31", "2026-08")).toBe(true);
    expect(isInPeriod("2026-08-31", "2026-09")).toBe(false);
    expect(isInPeriod(undefined, "2026-08")).toBe(false);
  });
});

describe("periodName", () => {
  it("reads as a month", () => {
    expect(periodName("2026-03")).toBe("March 2026");
  });

  it("falls back to the raw key rather than guessing", () => {
    expect(periodName("nonsense")).toBe("nonsense");
  });
});

describe("buildMonthlyFigures", () => {
  it("totals income, expenses and the net position", () => {
    const result = figures();
    expect(result.income).toBe(15000);
    expect(result.expenses).toBe(4000);
    expect(result.net).toBe(11000);
    expect(result.incomeCount).toBe(2);
    expect(result.expenseCount).toBe(1);
    expect(result.transactionCount).toBe(3);
  });

  it("ignores other months, deleted records and deleted members", () => {
    const result = figures();
    // July's transaction and August's deleted row must not appear.
    expect(result.income).toBe(15000);
    const sources = result.incomeByCategory.map((row) => row.name);
    expect(sources).toContain("Donations");
    expect(sources).not.toContain("Old Month");
  });

  it("lists categories largest first", () => {
    const result = figures();
    expect(result.incomeByCategory).toEqual([
      { name: "Donations", amount: 10000 },
      { name: "Offerings", amount: 5000 },
    ]);
    expect(result.expenseByCategory).toEqual([
      { name: "Events", amount: 4000 },
    ]);
  });

  it("measures dues against the members who were asked to pay", () => {
    const result = figures();
    // Asked: Millison 2 (one excused → 1), Reuben 1 (excused → 0), Jacob 1.
    expect(result.dues.expected).toBe(4000);
    // Received: Ama 2000 + Adjoa 500 + Kwesi 2000 (the deleted payment and
    // July's are excluded).
    expect(result.dues.collected).toBe(4500);
    expect(result.dues.outstanding).toBe(1500);
    expect(result.dues.membersFullyPaid).toBe(1);
    expect(result.dues.membersOwing).toBe(1);
    expect(result.dues.membersExcused).toBe(2);
    expect(result.dues.rate).toBeCloseTo(1.125, 5);
  });

  it("reports each class, using ministry order", () => {
    const result = figures();
    expect(result.classes.map((row) => row.className)).toEqual([
      "Millison",
      "Reuben",
      "Romina",
      "Jacob",
    ]);
    const millison = result.classes[0];
    expect(millison.members).toBe(2);
    expect(millison.expected).toBe(MONTHLY_CLASS_FIXTURE_EXPECTED);
    expect(millison.collected).toBe(2000);
    expect(millison.outstanding).toBe(0);
    expect(millison.fullyPaid).toBe(1);
  });

  it("still counts money paid by someone who has gone inactive", () => {
    const result = figures();
    const romina = result.classes.find((row) => row.className === "Romina");
    expect(romina?.expected).toBe(0);
    expect(romina?.collected).toBe(2000);
  });

  it("counts confirmed collections and anything still awaiting review", () => {
    const result = figures();
    // July's confirmed collection is a different month's report.
    expect(result.submissions.accepted).toEqual([
      { className: "Millison", amount: 8000 },
    ]);
    expect(result.submissions.pending).toBe(1);
    expect(result.submissions.rejected).toBe(1);
  });

  it("asks for nothing when no dues amount is configured", () => {
    const result = buildMonthlyFigures({ ...MONTHLY_FIXTURE, dueAmount: 0 });
    expect(result.dues.expected).toBe(0);
    expect(result.dues.outstanding).toBe(0);
    expect(result.dues.rate).toBeNull();
    // Money still recorded is still money received.
    expect(result.dues.collected).toBe(4500);
  });

  it("knows when a month has nothing to report", () => {
    const result = buildMonthlyFigures({
      period: "2020-01",
      transactions: [],
      members: [],
      payments: [],
      submissions: [],
      dueAmount: 2000,
    });
    expect(result.hasActivity).toBe(false);
    expect(result.dues.rate).toBeNull();
  });
});

describe("csvCell", () => {
  it("leaves a plain value alone", () => {
    expect(csvCell("INC-0001")).toBe("INC-0001");
  });

  it("quotes anything that would break the row", () => {
    expect(csvCell("Ama, Kojo")).toBe('"Ama, Kojo"');
    expect(csvCell('He said "thanks"')).toBe('"He said ""thanks"""');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
  });
});

describe("buildMonthlyReportCsv", () => {
  it("writes a header and the month's rows, oldest first", () => {
    const csv = buildMonthlyReportCsv(MONTHLY_FIXTURE.transactions, "2026-08");
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(
      "Reference,Date,Type,Category,Counterparty,Amount (GHS),Recorded by,Notes",
    );
    expect(lines[1]).toContain("INC-0001");
    expect(lines[2]).toContain("INC-0002");
    expect(lines[3]).toContain("EXP-0001");
  });

  it("excludes deleted records and other months", () => {
    const csv = buildMonthlyReportCsv(MONTHLY_FIXTURE.transactions, "2026-08");
    expect(csv).not.toContain("INC-0003");
    expect(csv).not.toContain("INC-0099");
  });

  it("finishes with totals a spreadsheet can read", () => {
    const csv = buildMonthlyReportCsv(MONTHLY_FIXTURE.transactions, "2026-08");
    expect(csv).toContain(",,TOTAL INCOME,,,150.00,,");
    expect(csv).toContain(",,TOTAL EXPENSES,,,40.00,,");
    expect(csv).toContain(",,NET,,,110.00,,");
  });

  it("keeps a note containing a comma inside one cell", () => {
    const csv = buildMonthlyReportCsv(
      [
        {
          type: "income",
          amount: 100,
          date: "2026-08-05",
          category: "Donations",
          counterparty: "Ama",
          notes: "from Ama, for the choir",
          reference: "INC-0007",
        },
      ],
      "2026-08",
    );
    expect(csv).toContain('"from Ama, for the choir"');
  });
});

describe("reportAttachmentName", () => {
  it("builds a safe filename from the ministry name", () => {
    expect(reportAttachmentName("Gethsemane Youth Ministry", "2026-08")).toBe(
      "Gethsemane-Youth-Ministry-2026-08-transactions.csv",
    );
  });

  it("strips characters that would confuse a filesystem or a header", () => {
    const name = reportAttachmentName('St "Mary"/East: Youth', "2026-08");
    expect(name).not.toContain('"');
    expect(name).not.toContain("/");
    expect(name).toContain("2026-08-transactions.csv");
  });

  it("never yields a nameless attachment", () => {
    expect(reportAttachmentName("   ", "2026-08")).toBe(
      "Ministry-2026-08-transactions.csv",
    );
  });
});

describe("renderMonthlyReportEmail", () => {
  const email = () =>
    renderMonthlyReportEmail({
      ministry: "Gethsemane Youth Ministry",
      figures: figures(),
      attachmentName: "Gethsemane-Youth-Ministry-2026-08-transactions.csv",
      recipientName: "Ama",
    });

  it("names the month in the subject", () => {
    expect(email().subject).toBe(
      "Gethsemane Youth Ministry — financial report for August 2026",
    );
  });

  it("carries the same figures in the plain-text and HTML bodies", () => {
    const rendered = email();
    for (const body of [rendered.text, rendered.html]) {
      expect(body).toContain("GHS 150.00");
      expect(body).toContain("GHS 40.00");
      expect(body).toContain("GHS 110.00");
      expect(body).toContain("August 2026");
    }
  });

  it("renders a styled document, not plain words", () => {
    const html = email().html;
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("#66BB6A");
    expect(html).toContain("Monthly Financial Report");
  });

  it("quotes the collection rate and the outstanding balance", () => {
    const rendered = email();
    expect(rendered.html).toContain("113%");
    expect(rendered.text).toContain("113%");
    // 1500 pesewas outstanding, i.e. GHS 15.00.
    expect(rendered.text).toContain("GHS 15.00");
  });

  it("says which file is attached", () => {
    expect(email().text).toContain(
      "Gethsemane-Youth-Ministry-2026-08-transactions.csv",
    );
  });

  it("escapes a category an Administrator typed", () => {
    const nasty = buildMonthlyFigures({
      ...MONTHLY_FIXTURE,
      transactions: [
        {
          type: "income",
          amount: 100,
          date: "2026-08-02",
          category: '<img src=x onerror="alert(1)">',
          reference: "INC-0001",
        },
      ],
    });
    const rendered = renderMonthlyReportEmail({
      ministry: "<b>Ministry</b>",
      figures: nasty,
    });
    expect(rendered.html).not.toContain("<img src=x");
    expect(rendered.html).toContain("&lt;img src=x");
    expect(rendered.html).toContain("&lt;b&gt;Ministry&lt;/b&gt;");
  });
});

describe("senderName", () => {
  it("wraps Brevo's machine address in the app name by default", () => {
    expect(senderName(undefined)).toBe("Steward");
    expect(senderName("")).toBe("Steward");
    expect(senderName("   ")).toBe("Steward");
  });

  it("lets the ministry set its own display name", () => {
    expect(senderName("  Gethsemane Youth  ")).toBe("Gethsemane Youth");
  });
});
