import { format } from "date-fns";
import { Printer, XCircle } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { renderToStaticMarkup } from "react-dom/server";

import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { fmtGHS } from "@/lib/currency";
import type { Receipt } from "@/lib/db";
import { printHtml } from "@/lib/print";

interface Props {
  receipt: Receipt | null;
  ministryName: string;
  onClose: () => void;
  onCancel?: (receipt: Receipt) => void;
  canCancel?: boolean;
}

/** Escape text for safe embedding inside the standalone print document. */
function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Build the standalone receipt document that gets printed / saved as PDF. */
function buildReceiptPrintHtml(
  receipt: Receipt,
  ministryName: string,
): string {
  const cancelled = receipt.status === "Cancelled";
  const verifyUrl = `${window.location.origin}/verify/${receipt.verificationCode}`;
  const qrSvg = renderToStaticMarkup(
    <QRCodeSVG value={verifyUrl} size={88} level="M" />,
  );
  // The printed receipt is always on white paper, so it needs the DARK mark.
  // Despite its name, `sidebarr-logo.png` is the dark artwork
  // (avg rgb(35,37,30)); `sidebar-logo.png` is near-white and vanishes here.
  // The print document lives in an about:blank iframe, so the asset URL must
  // be absolute to resolve against the app origin.
  const logoUrl = `${window.location.origin}${import.meta.env.BASE_URL}sidebarr-logo.png`;

  const field = (label: string, value: string) => `
    <div class="field">
      <label>${esc(label)}</label>
      <b>${esc(value) || "&mdash;"}</b>
    </div>`;

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Receipt ${esc(receipt.number)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    color: #14150f;
    background: #ffffff;
    font-size: 12px;
    line-height: 1.45;
  }
  .receipt {
    max-width: 640px;
    margin: 0 auto;
    border: 1.5px solid #20211d;
    border-radius: 10px;
    padding: 22px;
  }
  .head { display: flex; align-items: flex-start; gap: 12px; }
  .head img.logo { flex: none; }
  .mark {
    width: 38px; height: 38px; flex: none;
    border-radius: 9px;
    background: #2e7d46;
    color: #ffffff;
    display: flex; align-items: center; justify-content: center;
    font-weight: 700; font-size: 17px;
  }
  .org b { display: block; font-size: 13px; letter-spacing: -0.01em; }
  .org span { font-size: 9px; color: #6e6c62; }
  .status {
    margin-left: auto;
    font-size: 9px; letter-spacing: 0.14em; text-transform: uppercase;
    border: 1px solid #2e7d46; color: #2e7d46;
    border-radius: 6px; padding: 3px 9px; white-space: nowrap;
  }
  .status.cancelled { border-color: #b45309; color: #b45309; }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px 18px;
    border-top: 1px solid #20211d;
    margin-top: 14px; padding-top: 14px;
  }
  .field label {
    display: block;
    font-size: 8.5px; text-transform: uppercase; letter-spacing: 0.12em;
    color: #6e6c62;
  }
  .field b { font-size: 11.5px; font-weight: 600; overflow-wrap: anywhere; }
  .meta { border-top: 1px solid #20211d; margin-top: 12px; padding-top: 12px; font-size: 11px; }
  .meta span { color: #6e6c62; }
  .particulars {
    border: 1px solid #20211d; border-radius: 7px;
    background: #faf9f4;
    margin-top: 12px; padding: 11px 13px;
    font-size: 11px; white-space: pre-wrap; overflow-wrap: anywhere;
  }
  .total {
    display: flex; align-items: flex-end; justify-content: space-between;
    gap: 16px;
    border-top: 1px solid #20211d;
    margin-top: 14px; padding-top: 14px;
  }
  .amount label {
    display: block;
    font-size: 8.5px; text-transform: uppercase; letter-spacing: 0.12em;
    color: #6e6c62;
  }
  .amount b { font-size: 24px; font-weight: 700; }
  .amount b.cancelled { color: #b45309; text-decoration: line-through; }
  .qr { text-align: right; flex: none; }
  .qr code {
    display: block; font-size: 9px; letter-spacing: 0.1em;
    color: #6e6c62; margin-top: 5px;
  }
  .verify {
    text-align: center; font-size: 9px; color: #6e6c62;
    border-top: 1px solid #20211d;
    margin-top: 14px; padding-top: 10px;
  }
</style>
</head>
<body>
  <div class="receipt">
    <div class="head">
      <img
        class="logo"
        src="${esc(logoUrl)}"
        alt="Steward"
        width="38"
        height="38"
      />
      <div class="org">
        <b>Gethsemane Youth Ministry</b>
        <span>Financial Department &middot; ${esc(ministryName)}</span>
      </div>
      <div class="status${cancelled ? " cancelled" : ""}">${cancelled ? "Cancelled" : "Valid"}</div>
    </div>

    <div class="grid">
      ${field("Receipt no.", receipt.number)}
      ${field("Date", format(new Date(receipt.date), "dd MMM yyyy"))}
      ${field("Type", receipt.type)}
      ${field("Reference", receipt.reference ?? "")}
      ${field("Received by", receipt.receivedBy ?? "")}
      ${field("Issued by", receipt.issuedBy ?? "")}
    </div>

    ${
      receipt.memberName
        ? `<p class="meta"><span>Member: </span>${esc(receipt.memberName)}</p>`
        : ""
    }
    ${
      receipt.className
        ? `<p class="meta"><span>Class: </span>${esc(receipt.className)} Class</p>`
        : ""
    }

    <div class="particulars">${esc(receipt.particulars)}</div>

    <div class="total">
      <div class="amount">
        <label>Amount</label>
        <b class="${cancelled ? "cancelled" : ""}">${esc(fmtGHS(receipt.amount))}</b>
      </div>
      <div class="qr">
        ${qrSvg}
        <code>${esc(receipt.verificationCode)}</code>
      </div>
    </div>

    <p class="verify">Verify at ${esc(verifyUrl)}</p>
  </div>
  <script>
    (function () {
      var img = document.querySelector("img.logo");
      if (!img) return;
      function fallback() {
        if (!img.parentNode) return;
        var mark = document.createElement("div");
        mark.className = "mark";
        mark.textContent = "S";
        img.parentNode.replaceChild(mark, img);
      }
      if (img.complete && img.naturalWidth === 0) { fallback(); return; }
      img.addEventListener("error", fallback);
    })();
  </script>
</body>
</html>`;
}

export function ReceiptView({
  receipt,
  ministryName,
  onClose,
  onCancel,
  canCancel,
}: Props) {
  if (!receipt) return null;

  const cancelled = receipt.status === "Cancelled";

  return (
    <Dialog open={!!receipt} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-mono">Official receipt</DialogTitle>
        </DialogHeader>

        <div className="rounded-md border bg-card p-5">
          <div className="flex items-center gap-3">
            <Logo width={38} height={38} alt="" />
            <div className="min-w-0">
              <p className="text-sm font-semibold leading-tight tracking-tight">
                Gethsemane Youth Ministry
              </p>
              <p className="font-mono text-[10px] text-muted-foreground">
                Financial Department · {ministryName}
              </p>
            </div>
            <Badge
              variant="outline"
              className={
                cancelled
                  ? "ml-auto border-expense/40 bg-expense/10 font-mono text-[10px] uppercase text-expense"
                  : "ml-auto border-income/40 bg-income/10 font-mono text-[10px] uppercase text-income"
              }
            >
              {cancelled ? "Cancelled" : "Valid"}
            </Badge>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 border-t pt-4 font-mono text-xs">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Receipt no.
              </p>
              <p className="mt-0.5 font-semibold">{receipt.number}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Date
              </p>
              <p className="mt-0.5">
                {format(new Date(receipt.date), "dd MMM yyyy")}
              </p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Type
              </p>
              <p className="mt-0.5">{receipt.type}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Reference
              </p>
              <p className="mt-0.5">{receipt.reference || "—"}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Received by
              </p>
              <p className="mt-0.5">{receipt.receivedBy || "—"}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Issued by
              </p>
              <p className="mt-0.5">{receipt.issuedBy || "—"}</p>
            </div>
          </div>

          {receipt.memberName && (
            <p className="mt-3 border-t pt-3 font-mono text-xs">
              <span className="text-muted-foreground">Member: </span>
              {receipt.memberName}
            </p>
          )}
          {receipt.className && (
            <p className="mt-1 font-mono text-xs">
              <span className="text-muted-foreground">Class: </span>
              {receipt.className} Class
            </p>
          )}

          <p className="mt-3 rounded-md border bg-muted/40 p-3 text-xs leading-5">
            {receipt.particulars}
          </p>

          <div className="mt-4 flex items-end justify-between border-t pt-4">
            <div className="font-mono">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Amount
              </p>
              <p
                className={`mt-0.5 text-xl font-bold tabular-nums ${
                  cancelled ? "text-expense line-through" : "text-foreground"
                }`}
              >
                {fmtGHS(receipt.amount)}
              </p>
            </div>
            <div className="text-right">
              <QRCodeSVG value={`${window.location.origin}/verify/${receipt.verificationCode}`} size={76} />
              <p className="mt-1 font-mono text-[10px] tracking-wider text-muted-foreground">
                {receipt.verificationCode}
              </p>
            </div>
          </div>

          <p className="mt-4 border-t pt-3 text-center font-mono text-[10px] text-muted-foreground">
            Verify at {window.location.origin}/verify/{receipt.verificationCode}
          </p>
        </div>

        <DialogFooter className="flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => printHtml(buildReceiptPrintHtml(receipt, ministryName))}
          >
            <Printer className="mr-2 size-4" />
            Print / PDF
          </Button>
          {canCancel && onCancel && (
            <Button
              type="button"
              variant="outline"
              className="border-expense/40 text-expense hover:bg-expense/10"
              onClick={() => onCancel(receipt)}
              disabled={cancelled}
            >
              <XCircle className="mr-2 size-4" />
              {cancelled ? "Cancelled" : "Cancel receipt"}
            </Button>
          )}
          <Button type="button" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
