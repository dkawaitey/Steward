import { format } from "date-fns";
import { BadgeCheck, BadgeX, CheckCircle2, ShieldQuestion, XCircle } from "lucide-react";
import { useQuery } from "convex/react";
import { Link, useParams } from "react-router";

import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { fmtGHS } from "@/lib/currency";

export default function VerifyPage() {
  const { code } = useParams<{ code: string }>();
  const receiptQuery = useQuery(
    api.data.findReceiptByCode,
    code ? { code } : "skip",
  );

  const loaded = receiptQuery !== undefined;
  const receipt = (receiptQuery as Record<string, unknown> | null) ?? null;

  const status = !loaded ? "loading" : !receipt ? "invalid" : (receipt.status as string);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-md">
        <p className="text-center font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">
          Gethsemane Youth Ministry · Financial Department
        </p>
        <h1 className="mt-1 text-center text-2xl font-bold tracking-tight">
          Receipt Verification
        </h1>

        <Card className="mt-6 shadow-none">
          <CardHeader className="pb-2">
            <CardTitle className="font-mono text-sm">
              Code: <span className="text-primary">{code}</span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {status === "loading" ? (
              <p className="py-8 text-center font-mono text-sm text-muted-foreground">
                Checking the shared ledger…
              </p>
            ) : status === "invalid" ? (
              <div className="flex flex-col items-center gap-3 py-8 text-center">
                <BadgeX className="size-10 text-expense" />
                <p className="text-lg font-semibold text-expense">Invalid</p>
                <p className="text-sm text-muted-foreground">
                  No receipt matches this verification code. The code may be
                  mistyped, or the receipt was never issued.
                </p>
              </div>
            ) : receipt && status === "Cancelled" ? (
              <div className="flex flex-col items-center gap-3 py-8 text-center">
                <XCircle className="size-10 text-expense" />
                <p className="text-lg font-semibold text-expense">Cancelled</p>
                <ReceiptSummary receipt={receipt} />
                <p className="text-sm text-muted-foreground">
                  This receipt was cancelled after it was issued.
                </p>
              </div>
            ) : receipt ? (
              <div className="flex flex-col items-center gap-3 py-4 text-center">
                <BadgeCheck className="size-10 text-income" />
                <p className="text-lg font-semibold text-income">
                  Valid receipt
                </p>
                <ReceiptSummary receipt={receipt} />
              </div>
            ) : null}
          </CardContent>
        </Card>

        <div className="mt-4 flex flex-col items-center gap-2">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldQuestion className="size-3.5" />
            This page shows only public receipt information — no private
            financial detail is exposed.
          </p>
          <Button type="button" variant="outline" size="sm" asChild>
            <Link to="/">
              <CheckCircle2 className="mr-2 size-4" />
              Back to Steward
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

function ReceiptSummary({ receipt }: { receipt: Record<string, unknown> }) {
  // The public verification endpoint returns limited data (status, type,
  // ministryName, verificationCode) to avoid leaking financial details.
  // Display only what's available — fields that aren't present show as "—".
  const number = receipt.number as string | undefined;
  const date = receipt.date as string | undefined;
  const type = receipt.type as string | undefined;
  const particulars = receipt.particulars as string | undefined;
  const amount = receipt.amount as number | undefined;
  const receivedBy = receipt.receivedBy as string | undefined;
  const ministryName = receipt.ministryName as string | undefined;

  return (
    <div className="w-full space-y-1.5 rounded-md border bg-muted/40 p-4 text-left font-mono text-xs">
      {number && (
        <p>
          <span className="text-muted-foreground">Receipt no. </span>
          <span className="font-semibold">{number}</span>
        </p>
      )}
      {date && (
        <p>
          <span className="text-muted-foreground">Date </span>
          {format(new Date(date), "dd MMM yyyy")}
        </p>
      )}
      {type && (
        <p>
          <span className="text-muted-foreground">Type </span>
          {type}
        </p>
      )}
      {particulars && (
        <p>
          <span className="text-muted-foreground">Particulars </span>
          {particulars}
        </p>
      )}
      {amount !== undefined && (
        <p>
          <span className="text-muted-foreground">Amount </span>
          <span className="font-semibold tabular-nums">{fmtGHS(amount)}</span>
        </p>
      )}
      {receivedBy && (
        <p>
          <span className="text-muted-foreground">Received by </span>
          {receivedBy}
        </p>
      )}
      {ministryName && !number && !date && !amount && (
        <p>
          <span className="text-muted-foreground">Ministry </span>
          {ministryName}
        </p>
      )}
    </div>
  );
}
