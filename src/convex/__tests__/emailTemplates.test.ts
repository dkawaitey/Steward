/**
 * Branded dues reminder email.
 *
 * Two things must hold: the figures a member reads in the HTML match the ones
 * in the plain-text part (both are generated from the same numbers), and any
 * value that can come from a member or from Settings is escaped, so a member
 * name can never inject markup into the ministry's email.
 */

import { describe, expect, it } from "bun:test";
import {
  escapeHtml,
  renderDuesChangedEmail,
  renderDuesPaymentEmail,
  renderDuesReminderEmail,
  renderSubmissionEmail,
} from "../emailTemplates";

const base = {
  memberName: "Ama Mensah",
  ministry: "Gethsemane Youth Ministry",
  periodLabel: "March 2026",
  dueAmount: 5000,
  paid: 2000,
  outstanding: 3000,
};

describe("escapeHtml", () => {
  it("neutralises every HTML-significant character", () => {
    expect(escapeHtml(`<script>alert("x")</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;",
    );
    expect(escapeHtml("Tom & Jerry's")).toBe("Tom &amp; Jerry&#39;s");
  });
});

describe("renderDuesReminderEmail", () => {
  it("quotes the outstanding balance in subject, text and html", () => {
    const { subject, text, html } = renderDuesReminderEmail(base);
    expect(subject).toContain("March 2026");
    expect(subject).toContain("Gethsemane Youth Ministry");
    for (const body of [text, html]) {
      expect(body).toContain("Ama Mensah");
      expect(body).toContain("March 2026");
    }
    // GHS 30.00 outstanding (amounts are stored in pesewas).
    expect(text).toContain("Outstanding:   GHS 30.00");
    expect(html).toContain("GHS 30.00");
  });

  it("always renders a full styled document, not bare words", () => {
    const { html } = renderDuesReminderEmail(base);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Outstanding balance");
    expect(html).toContain("#66BB6A");
  });

  it("shows the payment instructions block only when there are any", () => {
    const without = renderDuesReminderEmail(base);
    expect(without.html).not.toContain("How to pay");

    const with_ = renderDuesReminderEmail({
      ...base,
      instructions: "Pay by MoMo to 0244 000 000.\nThank you.",
    });
    expect(with_.html).toContain("How to pay");
    expect(with_.html).toContain("0244 000 000");
    // Newlines survive as line breaks in HTML and as real newlines in text.
    expect(with_.html).toContain("<br />");
    expect(with_.text).toContain("Pay by MoMo to 0244 000 000.\nThank you.");
  });

  it("escapes values that come from members or settings", () => {
    const { html } = renderDuesReminderEmail({
      ...base,
      memberName: `<img src=x onerror="steal()">`,
      instructions: "</td><script>bad()</script>",
    });
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;img src=x");
  });
});

describe("renderDuesPaymentEmail", () => {
  const input = {
    memberName: "Ama",
    ministry: "Gethsemane Youth Ministry",
    periodLabel: "March 2026",
    amount: 1000,
    method: "Cash",
  };

  it("marks a corrected payment as updated", () => {
    const { subject, text, html } = renderDuesPaymentEmail({
      ...input,
      updated: true,
    });
    expect(subject).toContain("dues updated");
    expect(text).toContain("have been updated");
    expect(html).toContain("have been updated");
  });
});

describe("renderDuesChangedEmail", () => {
  const input = {
    ministry: "Gethsemane Youth Ministry",
    title: "Monthly dues updated",
    body: "Monthly dues changed from GHS 5.00 to GHS 8.00, effective April 2026.",
  };

  it("carries the admin's headline and message into both bodies", () => {
    const { subject, text, html } = renderDuesChangedEmail(input);
    expect(subject).toBe("Gethsemane Youth Ministry — Monthly dues updated");
    expect(text).toContain("GHS 8.00");
    expect(html).toContain("GHS 8.00");
    expect(html).toContain("<!DOCTYPE html>");
  });

  it("escapes an announcement typed by an admin", () => {
    const { html } = renderDuesChangedEmail({
      ...input,
      body: `<script>evil()</script>`,
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("renderSubmissionEmail", () => {
  const input = {
    ministry: "Gethsemane Youth Ministry",
    event: "submitted" as const,
    className: "Millison",
    periodLabel: "March 2026",
    amount: 12500,
    submittedBy: "Ama Mensah",
  };

  it("names the class, period and amount", () => {
    const { subject, text, html } = renderSubmissionEmail(input);
    expect(subject).toContain("Millison Class");
    expect(subject).toContain("awaiting review");
    for (const body of [text, html]) {
      expect(body).toContain("Millison Class");
      expect(body).toContain("March 2026");
      expect(body).toContain("GHS 125.00");
      expect(body).toContain("Ama Mensah");
    }
  });

  it("gives each step of the workflow a distinct subject", () => {
    const accept = renderSubmissionEmail({ ...input, event: "accepted" });
    const reject = renderSubmissionEmail({
      ...input,
      event: "rejected",
      reason: "Amount does not match the recorded payments.",
    });
    expect(accept.subject).toContain("accepted");
    expect(reject.subject).toContain("rejected");
    expect(reject.subject).not.toBe(accept.subject);
    // The rejection reason is shown in the email and the record is not hidden.
    expect(reject.html).toContain("Amount does not match the recorded payments.");
    expect(reject.html).toContain("audit log");
  });

  it("escapes the class, submitter and reason", () => {
    const { html } = renderSubmissionEmail({
      ...input,
      className: "<b>Millison</b>",
      submittedBy: `<img src=x onerror="steal()">`,
      event: "rejected",
      reason: "<script>evil()</script>",
    });
    expect(html).not.toContain("<b>Millison");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
  });
});
