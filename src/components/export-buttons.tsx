import { FileSpreadsheet, FileText } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * The standard CSV + PDF export button pair. Every page that shows an
 * exportable table renders this in its header and wires it to the shared
 * `exportCsv` / `exportPdf` helpers.
 */
export function ExportButtons({
  onCsv,
  onPdf,
}: {
  onCsv: () => void;
  onPdf: () => void;
}) {
  return (
    <>
      <Button type="button" variant="outline" onClick={onCsv}>
        <FileSpreadsheet className="mr-2 size-4" />
        Export CSV
      </Button>
      <Button type="button" variant="outline" onClick={onPdf}>
        <FileText className="mr-2 size-4" />
        Export PDF
      </Button>
    </>
  );
}
