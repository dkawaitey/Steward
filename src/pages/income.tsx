import { format } from "date-fns";
import { ArrowDownToLine, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { ExportButtons } from "@/components/export-buttons";
import { PageLoading } from "@/components/page-loading";
import { StatCard } from "@/components/stat-card";
import { TransactionDetail } from "@/components/transaction-detail";
import { TransactionForm } from "@/components/transaction-form";
import { TransactionTable } from "@/components/transaction-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { useActiveTransactions, useTransactionsLoaded } from "@/hooks/use-transactions";
import { fmtGHS } from "@/lib/currency";
import { type Transaction, type TransactionType } from "@/lib/db";
import { exportCsv, exportPdf } from "@/lib/export";

interface FormState {
  open: boolean;
  type: TransactionType;
  transaction: Transaction | null;
}

export default function IncomePage() {
  const loaded = useTransactionsLoaded();
  const active = useActiveTransactions();
  const { user } = useAuth();
  const identity = (user?.name ?? user?.email ?? "").trim();
  const [form, setForm] = useState<FormState>({
    open: false,
    type: "income",
    transaction: null,
  });
  const [detail, setDetail] = useState<Transaction | null>(null);

  const income = useMemo(() => active.filter((t) => t.type === "income"), [active]);

  const stats = useMemo(() => {
    const monthKey = format(new Date(), "yyyy-MM");
    let total = 0;
    let thisMonth = 0;
    for (const t of income) {
      total += t.amount;
      if (t.date.startsWith(monthKey)) thisMonth += t.amount;
    }
    return { total, thisMonth, count: income.length };
  }, [income]);

  const exportDate = format(new Date(), "yyyy-MM-dd");
  const exportColumns = ["Reference", "Date", "Category", "Amount", "Recorded By", "Notes"];
  const exportRows = (txs: Transaction[]) =>
    txs.map((t) => [
      t.reference,
      t.date,
      t.category,
      fmtGHS(t.amount),
      t.recordedBy,
      t.notes,
    ]);

  const handleCsv = () => {
    exportCsv(`steward-income-${exportDate}.csv`, exportColumns, exportRows(income));
    toast.success("Income exported as CSV");
  };
  const handlePdf = () => {
    exportPdf({
      filename: `steward-income-${exportDate}.pdf`,
      title: "Income Ledger",
      subtitle: `${income.length} records · Total: ${fmtGHS(stats.total)}`,
      columns: exportColumns,
      rows: exportRows(income),
    });
    toast.success("Income exported as PDF");
  };

  if (!loaded) return <PageLoading />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">
            Income Ledger
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportButtons onCsv={handleCsv} onPdf={handlePdf} />
          <Button
            type="button"
            onClick={() => setForm({ open: true, type: "income", transaction: null })}
          >
            <Plus className="mr-2 size-4" />
            Record income
          </Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Total Income"
          value={fmtGHS(stats.total)}          tone="income"
          icon={ArrowDownToLine}
        />
        <StatCard
          label="This Month"
          value={fmtGHS(stats.thisMonth)}
          tone="income"
        />
        <StatCard label="Records" value={String(stats.count)} />
      </div>

      <Card className="shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold tracking-tight">
            All income
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <TransactionTable
            transactions={income}
            onOpenDetail={setDetail}
            onEdit={(t) => setForm({ open: true, type: t.type, transaction: t })}
            emptyTitle="No income recorded"
            emptyDescription="Record donations, offerings, fundraising income and contributions — everything is saved to the shared ledger."
          />
        </CardContent>
      </Card>

      <TransactionForm
        open={form.open}
        onOpenChange={(open) => setForm((f) => ({ ...f, open }))}
        type={form.type}
        transaction={form.transaction}
        active={active}
        defaultRecordedBy={identity}
      />

      <TransactionDetail
        transaction={detail}
        onClose={() => setDetail(null)}
        onEdit={(t) => {
          setDetail(null);
          setForm({ open: true, type: t.type, transaction: t });
        }}
        currentUser={identity}
      />
    </div>
  );
}
