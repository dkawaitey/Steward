/**
 * Shared table export helpers.
 *
 * Every exportable page (Ledger, Members, Dues, Receipts, Budget, Audit Log,
 * Reports) routes through these so CSV and PDF exports behave identically:
 * CSV downloads a .csv file, PDF builds an official report via `downloadPdf`
 * and either downloads it or opens it in the browser's PDF viewer.
 */

import { downloadBlob } from "./download";
import { downloadPdf } from "./pdf";

function escapeCsv(value: string | number): string {
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Download a table as a UTF-8 CSV file. */
export function exportCsv(
  filename: string,
  columns: string[],
  rows: (string | number)[][],
): void {
  const csv = [columns, ...rows]
    .map((row) => row.map(escapeCsv).join(","))
    .join("\n");
  downloadBlob(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
    filename,
  );
}

/** Build and deliver a table as a PDF report (download or viewer tab). */
export function exportPdf(options: {
  filename: string;
  title: string;
  subtitle?: string;
  columns: string[];
  rows: (string | number)[][];
}): void {
  // Fire-and-forget: the async jsPDF generation is handled internally.
  downloadPdf({
    filename: options.filename,
    title: options.title,
    subtitle: options.subtitle,
    table: { columns: options.columns, rows: options.rows },
  });
}
