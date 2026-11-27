import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { ExportButtons } from "@/components/export-buttons";
import { PageLoading } from "@/components/page-loading";
import { StatCard } from "@/components/stat-card";
import { TransactionDetail } from "@/components/transaction-detail";
import { TransactionForm } from "@/components/transaction-form";
import { TransactionTable } from "@/components/transaction-table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuth } from "@/hooks/use-auth";
import { useActiveTransactions, useTransactionsLoaded } from "@/hooks/use-transactions";
import { fmtGHS } from "@/lib/currency";
import type { Transaction, TransactionType } from "@/lib/db";
import { exportCsv, exportPdf } from "@/lib/export";
import { matchesIdentity } from "@/lib/staff";

type TypeFilter = "all" | TransactionType;

interface FormState {
  open: boolean;
  type: TransactionType;
  transaction: Transaction | null;
}

export default function LedgerPage() {
  const loaded = useTransactionsLoaded();
  const active = useActiveTransactions();
  const { user } = useAuth();
  const identity = (user?.name ?? user?.email ?? "").trim();
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [monthFilter, setMonthFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [onlyMine, setOnlyMine] = useState(false);
  const [form, setForm] = useState<FormState>({
    open: false,
    type: "income",
    transaction: null,
  });
  const [detail, setDetail] = useState<Transaction | null>(null);

  const months = useMemo(() => {
    const set = new Set<string>();
    for (const t of active) set.add(t.date.slice(0, 7));
    return [...set].sort().reverse();
  }, [active]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return active.filter((t) => {
      if (typeFilter !== "all" && t.type !== typeFilter) return false;
      if (monthFilter !== "all" && !t.date.startsWith(monthFilter)) return false;
      if (onlyMine && !matchesIdentity(t.recordedBy, identity)) return false;
      if (q) {
        const haystack = [
          t.reference,
          t.category,
          t.counterparty,
          t.recordedBy,
          t.notes,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [active, typeFilter, monthFilter, query, onlyMine, identity]);

  const totals = useMemo(() => {
    let income = 0;
    let expenses = 0;
    for (const t of filtered) {
      if (t.type === "income") income += t.amount;
      else expenses += t.amount;
    }
    return { income, expenses, net: income - expenses };
  }, [filtered]);

  const exportDate = new Date().toISOString().slice(0, 10);
  const exportColumns = [
    "Reference",
    "Type",
    "Date",
    "Category",
    "Counterparty",
    "Recorded by",
    "Amount (GHS)",
    "Notes",
  ];
  const exportRows = (list: Transaction[]) =>
    list.map((t) => [
      t.reference,
      t.type,
      t.date,
      t.category,
      t.counterparty,
      t.recordedBy,
      (t.amount / 100).toFixed(2),
      t.notes,
    ]);

  const handleCsv = () => {
    exportCsv(
      `steward-ledger-${exportDate}.csv`,
      exportColumns,
      exportRows(filtered),
    );
    toast.success("Ledger exported as CSV");
  };

  const handlePdf = () => {
    exportPdf({
      filename: `steward-ledger-${exportDate}.pdf`,
      title: "Ledger",
      subtitle: `${filtered.length} records · ${typeFilter === "all" ? "all types" : typeFilter}${monthFilter === "all" ? "" : ` · ${monthFilter}`}`,
      columns: exportColumns,
      rows: exportRows(filtered),
    });
    toast.success("Ledger exported as PDF");
  };

  if (!loaded) return <PageLoading />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Ledger</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportButtons onCsv={handleCsv} onPdf={handlePdf} />
        </div>
      </div>

      <Card className="shadow-none">
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Search reference, category, vendor, notes…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-9 font-mono text-sm"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Select
              value={typeFilter}
              onValueChange={(value) => setTypeFilter(value as TypeFilter)}
            >
              <SelectTrigger className="w-full sm:w-36">
                <SelectValue placeholder="Type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                <SelectItem value="income">Income</SelectItem>
                <SelectItem value="expense">Expense</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={monthFilter}
              onValueChange={(value) => setMonthFilter(value)}
            >
              <SelectTrigger className="w-full sm:w-40">
                <SelectValue placeholder="Month" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All months</SelectItem>
                {months.map((month) => {
                  const [year, mon] = month.split("-");
                  const label = new Date(
                    Number(year),
                    Number(mon) - 1,
                    1,
                  ).toLocaleDateString("en-GB", {
                    month: "long",
                    year: "numeric",
                  });
                  return (
                    <SelectItem key={month} value={month}>
                      {label}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
            <label className="flex cursor-pointer items-center gap-2 rounded-md border bg-card px-3 py-2">
              <Checkbox
                checked={onlyMine}
                onCheckedChange={(checked) => setOnlyMine(checked === true)}
                id="only-mine"
              />
              <Label
                htmlFor="only-mine"
                className="font-mono text-xs text-muted-foreground"
              >
                Only my records
              </Label>
            </label>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Filtered Income"
          value={fmtGHS(totals.income)}
          tone="income"
        />
        <StatCard
          label="Filtered Expenses"
          value={fmtGHS(totals.expenses)}
          tone="expense"
        />
        <StatCard
          label="Filtered Net"
          value={fmtGHS(totals.net)}
          tone={totals.net < 0 ? "expense" : "default"}
          hint={`${filtered.length} records shown`}
        />
      </div>

      <Card className="shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold tracking-tight">
            All transactions
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <TransactionTable
            transactions={filtered}
            showType
            onOpenDetail={setDetail}
            onEdit={(t) => setForm({ open: true, type: t.type, transaction: t })}
            emptyTitle="No matching records"
            emptyDescription="Try clearing the filters, or record a new income or expense entry."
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
