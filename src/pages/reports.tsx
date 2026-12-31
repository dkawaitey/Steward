import { format } from "date-fns";
import {
  CloudUpload,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Loader2,
  Printer,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { useAction, useQuery } from "convex/react";

import { api } from "@/convex/_generated/api";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { toastFailure } from "@/lib/error-messages";

import { PageLoading } from "@/components/page-loading";
import { StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCollection } from "@/hooks/use-collection";
import { useMembers } from "@/hooks/use-members";
import { usePermissions } from "@/hooks/use-permissions";
import { useSettings } from "@/hooks/use-settings";
import { useActiveTransactions } from "@/hooks/use-transactions";
import { fmtCompact, fmtGHS } from "@/lib/currency";
import {
  classDuesSummaries,
  currentPeriod,
  memberDuesRows,
  periodLabel,
  shiftPeriod,
} from "@/lib/dues";
import type { DuesPayment, Receipt } from "@/lib/db";
import { type Budget } from "@/lib/db";
import { exportCsv, exportPdf } from "@/lib/export";
import { buildPdfBase64 } from "@/lib/pdf";
import { printHtml } from "@/lib/print";

/** Escape text for the standalone print document. */
function escHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Build a clean, standalone report document for the Print button. */
function buildReportPrintHtml(opts: {
  title: string;
  subtitle: string;
  columns: string[];
  rows: (string | number)[][];
}): string {
  const head = opts.columns
    .map((c) => `<th>${escHtml(c)}</th>`)
    .join("");
  const body = opts.rows
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${escHtml(String(cell))}</td>`).join("")}</tr>`,
    )
    .join("");
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${escHtml(opts.title)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    color: #14150f; background: #ffffff; font-size: 11px; line-height: 1.5;
  }
  h1 { font-size: 16px; letter-spacing: -0.01em; }
  .sub { margin-top: 4px; font-size: 10px; color: #6e6c62; }
  table { width: 100%; border-collapse: collapse; margin-top: 14px; }
  th {
    text-align: left; font-size: 9px; text-transform: uppercase;
    letter-spacing: 0.1em; color: #6e6c62;
    border-bottom: 1.5px solid #20211d; padding: 6px 8px;
  }
  td { border-bottom: 1px solid #dcd9cc; padding: 6px 8px; overflow-wrap: anywhere; }
  tr:last-child td { border-bottom: none; }
</style>
</head>
<body>
  <h1>${escHtml(opts.title)}</h1>
  <p class="sub">${escHtml(opts.subtitle)}</p>
  <table>
    <thead><tr>${head}</tr></thead>
    <tbody>${body}</tbody>
  </table>
</body>
</html>`;
}

const PIE_COLORS = ["#2f7d59", "#b5873c", "#6f8f78", "#a8562c", "#4a6f7d", "#7d6a45", "#5d7f6a", "#c0a068", "#9a958a"];

function ChartTip(props: {
  active?: boolean;
  label?: string | number;
  payload?: { name?: string; value?: number; color?: string }[];
}) {
  const { active, payload, label } = props;
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-md border bg-card px-3 py-2 font-mono text-xs shadow-sm">
      <p className="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground">
        {label}
      </p>
      {payload.map((entry) => (
        <p key={entry.name} className="tabular-nums" style={{ color: entry.color }}>
          {entry.name}: {fmtGHS(Math.round((entry.value ?? 0) * 100))}
        </p>
      ))}
    </div>
  );
}


type Range = "month" | "quarter" | "year" | "all";

function rangeFor(range: Range): { from: string; to: string } {
  const now = new Date();
  const to = now.toISOString().slice(0, 10);
  if (range === "all") return { from: "2000-01-01", to };
  if (range === "month") {
    const from = new Date(now.getFullYear(), now.getMonth(), 1)
      .toISOString()
      .slice(0, 10);
    return { from, to };
  }
  if (range === "quarter") {
    const q = Math.floor(now.getMonth() / 3);
    const from = new Date(now.getFullYear(), q * 3, 1)
      .toISOString()
      .slice(0, 10);
    return { from, to };
  }
  return { from: `${now.getFullYear()}-01-01`, to };
}

function monthBuckets(from: string, to: string): string[] {
  const out: string[] = [];
  let cursor = from.slice(0, 7);
  const end = to.slice(0, 7);
  while (cursor <= end) {
    out.push(cursor);
    cursor = shiftPeriod(cursor, 1);
  }
  return out;
}

export default function ReportsPage() {
  const settings = useSettings();
  const perms = usePermissions();
  const isOrgRole = perms.isOrgRole;
  const [params] = useSearchParams();
  const transactions = useActiveTransactions();
  const members = useMembers();
  const { records: payments, loaded: paymentsLoaded } =
    useCollection<DuesPayment>("dues");
  const { records: budgets } = useCollection<Budget>("budgets");
  const { records: receipts } = useCollection<Receipt>("receipts");

  const [range, setRange] = useState<Range>("year");
  const [classFilter, setClassFilter] = useState(
    params.get("class") ?? (perms.classScope || "all"),
  );
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [receivedByFilter, setReceivedByFilter] = useState("all");
  const [issuedByFilter, setIssuedByFilter] = useState("all");
  const [memberFilter, setMemberFilter] = useState("all");
  const [duesPeriod, setDuesPeriod] = useState(currentPeriod());
  const [tab, setTab] = useState("overview");
  const [uploading, setUploading] = useState(false);

  // Drive connection state — Admin only, so the query is skipped for everyone
  // else (the server would refuse them anyway).
  const drive = useQuery(
    api.drive.status,
    perms.isAdmin ? {} : "skip",
  );
  const uploadToDrive = useAction(api.driveNode.uploadReport);

  // Report tabs follow what the role may actually read server-side: a Class
  // Leader has no ledger or budget reach, so only the dues report is offered.
  const ledgerVisible = perms.canView("treasury");
  const budgetVisible = perms.canView("budget");
  const allowedTabs = useMemo(() => {
    const tabs: string[] = [];
    if (ledgerVisible) tabs.push("overview", "income", "expenses");
    tabs.push("dues");
    if (budgetVisible) tabs.push("budget");
    return tabs;
  }, [ledgerVisible, budgetVisible]);

  useEffect(() => {
    if (!allowedTabs.includes(tab)) setTab(allowedTabs[0]);
  }, [allowedTabs, tab]);

  const { from, to } = useMemo(() => rangeFor(range), [range]);

  // Every recorded transaction mints an official receipt, so the linked
  // receipt's "received by" / "issued by" are the authoritative values for
  // the all-transactions report filters.
  const receiptByTx = useMemo(() => {
    const map = new Map<string, { receivedBy: string; issuedBy: string }>();
    for (const r of receipts) {
      if (r.deletedAt !== null || !r.transactionId) continue;
      map.set(r.transactionId, {
        receivedBy: r.receivedBy,
        issuedBy: r.issuedBy,
      });
    }
    return map;
  }, [receipts]);

  const scopedTx = useMemo(
    () =>
      transactions.filter(
        (t) =>
          t.date >= from &&
          t.date <= to &&
          (categoryFilter === "all" || t.category === categoryFilter) &&
          (receivedByFilter === "all" ||
            (receiptByTx.get(t.id)?.receivedBy ?? t.recordedBy) ===
              receivedByFilter) &&
          (issuedByFilter === "all" ||
            (receiptByTx.get(t.id)?.issuedBy ?? t.recordedBy) ===
              issuedByFilter),
      ),
    [
      transactions,
      from,
      to,
      categoryFilter,
      receivedByFilter,
      issuedByFilter,
      receiptByTx,
    ],
  );

  const receivedByOptions = useMemo(() => {
    const set = new Set<string>();
    for (const t of transactions) {
      set.add(
        (receiptByTx.get(t.id)?.receivedBy || t.recordedBy || "").trim(),
      );
    }
    return [...set].filter(Boolean).sort();
  }, [transactions, receiptByTx]);

  const issuedByOptions = useMemo(() => {
    const set = new Set<string>();
    for (const t of transactions) {
      const issuer = receiptByTx.get(t.id)?.issuedBy?.trim();
      if (issuer) set.add(issuer);
    }
    return [...set].sort();
  }, [transactions, receiptByTx]);

  const totals = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const t of scopedTx) {
      if (t.type === "income") income += t.amount;
      else expense += t.amount;
    }
    return { income, expense, net: income - expense };
  }, [scopedTx]);

  const cashFlow = useMemo(() => {
    const buckets = monthBuckets(from, to);
    return buckets.map((key) => {
      const row = { key, label: periodLabel(key).split(" ")[0], income: 0, expenses: 0 };
      for (const t of scopedTx) {
        if (!t.date.startsWith(key)) continue;
        if (t.type === "income") row.income += t.amount / 100;
        else row.expenses += t.amount / 100;
      }
      return row;
    });
  }, [scopedTx, from, to]);

  const incomeBySource = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of scopedTx) {
      if (t.type !== "income") continue;
      map.set(t.category, (map.get(t.category) ?? 0) + t.amount);
    }
    return [...map.entries()]
      .map(([name, value]) => ({ name, value: value / 100 }))
      .sort((a, b) => b.value - a.value);
  }, [scopedTx]);

  const expenseByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of scopedTx) {
      if (t.type !== "expense") continue;
      map.set(t.category, (map.get(t.category) ?? 0) + t.amount);
    }
    return [...map.entries()]
      .map(([name, value]) => ({ name, value: value / 100 }))
      .sort((a, b) => b.value - a.value);
  }, [scopedTx]);

  const scopedMembers = useMemo(
    () => members.filter((m) => perms.inScope(m.className)),
    [members, perms],
  );
  const classRows = useMemo(
    () =>
      classDuesSummaries(scopedMembers, payments, duesPeriod, settings).filter(
        (c) => classFilter === "all" || c.className === classFilter,
      ),
    [scopedMembers, payments, duesPeriod, settings, classFilter],
  );
  const memberRows = useMemo(
    () =>
      memberDuesRows(scopedMembers, payments, duesPeriod, settings).filter(
        (m) =>
          (classFilter === "all" || m.member.className === classFilter) &&
          (memberFilter === "all" || m.member.id === memberFilter),
      ),
    [scopedMembers, payments, duesPeriod, settings, classFilter, memberFilter],
  );

  const budgetRows = useMemo(() => {
    return budgets
      .filter((b) => b.deletedAt === null)
      .map((b) => {
        const actual = transactions
          .filter(
            (t) =>
              t.type === "expense" &&
              t.category === b.category &&
              t.date.startsWith(b.period),
          )
          .reduce((s, t) => s + t.amount, 0);
        return { budget: b, actual, remaining: b.planned - actual };
      })
      .sort((a, b) => b.budget.period.localeCompare(a.budget.period));
  }, [budgets, transactions]);

  const classOptions = useMemo(() => {
    const used = new Set(scopedMembers.map((m) => m.className).filter(Boolean));
    return ["Millison", "Reuben", "Romina", "Jacob"].filter((c) => used.has(c));
  }, [scopedMembers]);

  const memberOptions = useMemo(
    () =>
      classFilter === "all"
        ? scopedMembers
        : scopedMembers.filter((m) => m.className === classFilter),
    [scopedMembers, classFilter],
  );

  const categoryOptions = useMemo(() => {
    const used = new Set(transactions.map((t) => t.category));
    return [...used].sort();
  }, [transactions]);

  const currentReport = () => {
    const date = new Date().toISOString().slice(0, 10);
    if (tab === "overview") {
      return {
        filename: `steward-cashflow-${date}`,
        title: "Cashflow report",
        columns: ["Month", "Income (GHS)", "Expenses (GHS)", "Net (GHS)"],
        rows: cashFlow.map((r) => [
          r.label,
          r.income.toFixed(2),
          r.expenses.toFixed(2),
          (r.income - r.expenses).toFixed(2),
        ]),
      };
    }
    if (tab === "income") {
      return {
        filename: `steward-income-${date}`,
        title: "Income by source",
        columns: ["Source", "Amount (GHS)"],
        rows: incomeBySource.map((r) => [r.name, r.value.toFixed(2)]),
      };
    }
    if (tab === "expenses") {
      return {
        filename: `steward-expenses-${date}`,
        title: "Expenses by category",
        columns: ["Category", "Amount (GHS)"],
        rows: expenseByCategory.map((r) => [r.name, r.value.toFixed(2)]),
      };
    }
    if (tab === "dues") {
      return {
        filename: `steward-dues-${date}`,
        title: "Monthly dues report",
        columns: [
          "Member",
          "Class",
          "Due (GHS)",
          "Paid (GHS)",
          "Balance (GHS)",
          "Status",
        ],
        rows: memberRows.map((r) => [
          r.member.name,
          r.member.className,
          (r.due / 100).toFixed(2),
          (r.paid / 100).toFixed(2),
          (r.balance / 100).toFixed(2),
          r.status,
        ]),
      };
    }
    return {
      filename: `steward-budget-${date}`,
      title: "Budget performance report",
      columns: [
        "Period",
        "Category",
        "Planned (GHS)",
        "Actual (GHS)",
        "Remaining (GHS)",
      ],
      rows: budgetRows.map((r) => [
        r.budget.period,
        r.budget.category,
        (r.budget.planned / 100).toFixed(2),
        (r.actual / 100).toFixed(2),
        (r.remaining / 100).toFixed(2),
      ]),
    };
  };

  const reportSubtitle = () =>
    `Period: ${from} to ${to}${receivedByFilter !== "all" ? ` · received by ${receivedByFilter}` : ""}${issuedByFilter !== "all" ? ` · issued by ${issuedByFilter}` : ""}`;

  const handleCsv = () => {
    const report = currentReport();
    exportCsv(`${report.filename}.csv`, report.columns, report.rows);
    toast.success("Report exported as CSV");
  };

  const handlePrint = () => {
    const report = currentReport();
    printHtml(
      buildReportPrintHtml({
        title: `${report.title} - ${settings.ministryName}`,
        subtitle: reportSubtitle(),
        columns: report.columns,
        rows: report.rows,
      }),
    );
  };

  const handlePdf = () => {
    const report = currentReport();
    exportPdf({
      filename: `${report.filename}.pdf`,
      title: `${report.title} - ${settings.ministryName}`,
      subtitle: reportSubtitle(),
      columns: report.columns,
      rows: report.rows,
    });
    toast.success("Report exported as PDF");
  };

  /**
   * Render the current report and upload it to the ministry's Google Drive
   * folder. The bytes uploaded are exactly the bytes the PDF export produces.
   */
  const handleDriveUpload = async () => {
    const report = currentReport();
    const filename = `${report.filename}.pdf`;
    setUploading(true);
    try {
      const pdfBase64 = await buildPdfBase64({
        filename,
        title: `${report.title} - ${settings.ministryName}`,
        subtitle: reportSubtitle(),
        table: { columns: report.columns, rows: report.rows },
      });
      const result = await uploadToDrive({
        filename,
        title: `${report.title} - ${settings.ministryName}`,
        subtitle: reportSubtitle(),
        pdfBase64,
      });
      toast.success(`Uploaded to ${result.folderName}`, {
        description: result.account
          ? `${filename} · saved as ${result.account}`
          : filename,
        ...(result.webLink
          ? {
              action: {
                label: "Open in Drive",
                onClick: () => window.open(result.webLink!, "_blank"),
              },
            }
          : {}),
      });
    } catch (error) {
      toastFailure(error, "Uploading a report to Google Drive");
    } finally {
      setUploading(false);
    }
  };

  if (!paymentsLoaded) return <PageLoading />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">
            Reports &amp; Analytics
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={handleCsv}>
            <FileSpreadsheet className="mr-2 size-4" />
            Export CSV
          </Button>
          <Button type="button" variant="outline" onClick={() => handlePdf()}>
            <FileText className="mr-2 size-4" />
            Export PDF
          </Button>
          <Button type="button" variant="outline" onClick={handlePrint}>
            <Printer className="mr-2 size-4" />
            Print
          </Button>
        </div>
      </div>

      <Card className="shadow-none">
        <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
          <Select value={range} onValueChange={(v) => setRange(v as Range)}>
            <SelectTrigger className="w-full font-mono text-xs sm:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="month">This month</SelectItem>
              <SelectItem value="quarter">This quarter</SelectItem>
              <SelectItem value="year">This year</SelectItem>
              <SelectItem value="all">All time</SelectItem>
            </SelectContent>
          </Select>
          <span className="font-mono text-xs text-muted-foreground">
            {from} → {to}
          </span>
          <div className="flex flex-1 flex-wrap gap-3 lg:justify-end">
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-full sm:w-44">
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {categoryOptions.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={receivedByFilter} onValueChange={setReceivedByFilter}>
              <SelectTrigger className="w-full sm:w-44">
                <SelectValue placeholder="Received by" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All received by</SelectItem>
                {receivedByOptions.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={issuedByFilter} onValueChange={setIssuedByFilter}>
              <SelectTrigger className="w-full sm:w-44">
                <SelectValue placeholder="Issued by" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All issued by</SelectItem>
                {issuedByOptions.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {isOrgRole ? (
              <Select value={classFilter} onValueChange={setClassFilter}>
                <SelectTrigger className="w-full sm:w-40">
                  <SelectValue placeholder="Class" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All classes</SelectItem>
                  {classOptions.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="flex h-9 w-full items-center rounded-md border px-3 text-sm font-medium sm:w-40">
                {classFilter === "all" ? "All classes" : `${classFilter} Class`}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap">
          {ledgerVisible && <TabsTrigger value="overview">Overview</TabsTrigger>}
          {ledgerVisible && <TabsTrigger value="income">Income</TabsTrigger>}
          {ledgerVisible && <TabsTrigger value="expenses">Expenses</TabsTrigger>}
          <TabsTrigger value="dues">Dues</TabsTrigger>
          {budgetVisible && <TabsTrigger value="budget">Budget</TabsTrigger>}
        </TabsList>

        <TabsContent value="overview" className="mt-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Total income" value={fmtGHS(totals.income)} tone="income" />
            <StatCard label="Total expenses" value={fmtGHS(totals.expense)} tone="expense" />
            <StatCard
              label="Net balance"
              value={fmtGHS(totals.net)}
              tone={totals.net < 0 ? "expense" : "income"}
            />
          </div>
          <Card className="mt-4 shadow-none">
            <CardHeader>
              <CardTitle className="text-sm font-semibold tracking-tight">
                Cash flow
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={cashFlow} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={4}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fontFamily: "var(--font-mono)", fill: "var(--muted-foreground)" }} />
                    <YAxis tickLine={false} axisLine={false} width={64} tickFormatter={(v: number) => fmtCompact(v * 100)} tick={{ fontSize: 10, fontFamily: "var(--font-mono)", fill: "var(--muted-foreground)" }} />
                    <Tooltip content={<ChartTip />} cursor={{ fill: "color-mix(in srgb, var(--primary) 10%, transparent)" }} />
                    <Bar dataKey="income" name="Income" fill="var(--chart-1)" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="expenses" name="Expenses" fill="var(--chart-2)" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="income" className="mt-4">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="shadow-none">
              <CardHeader>
                <CardTitle className="text-sm font-semibold tracking-tight">
                  Income by source
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={incomeBySource}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={45}
                        outerRadius={90}
                        paddingAngle={2}
                      >
                        {incomeBySource.map((entry, i) => (
                          <Cell key={entry.name} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip content={<ChartTip />} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {incomeBySource.map((s, i) => (
                    <span key={s.name} className="inline-flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                      <span className="size-2 rounded-sm" style={{ background: PIE_COLORS[i % PIE_COLORS.length] }} />
                      {s.name} · {fmtGHS(s.value * 100)}
                    </span>
                  ))}
                </div>
              </CardContent>
            </Card>
            <Card className="shadow-none">
              <CardHeader>
                <CardTitle className="text-sm font-semibold tracking-tight">
                  Income ledger
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Source</TableHead>
                      <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {incomeBySource.map((s) => (
                      <TableRow key={s.name}>
                        <TableCell className="font-medium">{s.name}</TableCell>
                        <TableCell className="font-mono text-xs tabular-nums">{fmtGHS(s.value * 100)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="expenses" className="mt-4">
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-sm font-semibold tracking-tight">
                Expense breakdown by category
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={expenseByCategory} layout="vertical" margin={{ top: 4, right: 16, left: 40, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" horizontal={false} />
                    <XAxis type="number" tickLine={false} axisLine={false} tickFormatter={(v: number) => fmtCompact(v * 100)} tick={{ fontSize: 10, fontFamily: "var(--font-mono)", fill: "var(--muted-foreground)" }} />
                    <YAxis type="category" dataKey="name" width={90} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
                    <Tooltip content={<ChartTip />} cursor={{ fill: "color-mix(in srgb, var(--primary) 8%, transparent)" }} />
                    <Bar dataKey="value" name="Spent" fill="var(--chart-1)" radius={[0, 4, 4, 0]} barSize={16} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {expenseByCategory.map((s) => (
                  <span key={s.name} className="inline-flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                    <span className="size-2 rounded-sm bg-warning" />
                    {s.name} · {fmtGHS(s.value * 100)}
                  </span>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="dues" className="mt-4">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Select value={duesPeriod} onValueChange={setDuesPeriod}>
              <SelectTrigger className="w-full font-mono text-xs sm:w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <SelectItem key={n} value={shiftPeriod(currentPeriod(), -n)}>
                    {periodLabel(shiftPeriod(currentPeriod(), -n))}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={memberFilter} onValueChange={setMemberFilter}>
              <SelectTrigger className="w-full sm:w-48">
                <SelectValue placeholder="Member" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All members</SelectItem>
                {memberOptions.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card className="shadow-none">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold tracking-tight">
                  Class collection performance
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Class</TableHead>
                      <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Expected</TableHead>
                      <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Collected</TableHead>
                      <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Outstanding</TableHead>
                      <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">%</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {classRows.map((c) => (
                      <TableRow key={c.className}>
                        <TableCell className="font-medium">{c.className}</TableCell>
                        <TableCell className="font-mono text-xs tabular-nums">{fmtGHS(c.expected)}</TableCell>
                        <TableCell className="font-mono text-xs tabular-nums text-income">{fmtGHS(c.collected)}</TableCell>
                        <TableCell className="font-mono text-xs tabular-nums text-expense">{fmtGHS(c.outstanding)}</TableCell>
                        <TableCell className="font-mono text-xs tabular-nums">{c.percentage}%</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card className="shadow-none">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold tracking-tight">
                  Member dues · {periodLabel(duesPeriod)}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Member</TableHead>
                      <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Class</TableHead>
                      <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Paid</TableHead>
                      <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Balance</TableHead>
                      <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {memberRows.slice(0, 12).map((r) => (
                      <TableRow key={r.member.id}>
                        <TableCell className="font-medium">{r.member.name}</TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">{r.member.className || "—"}</TableCell>
                        <TableCell className="font-mono text-xs tabular-nums text-income">{fmtGHS(r.paid)}</TableCell>
                        <TableCell className="font-mono text-xs tabular-nums text-expense">{fmtGHS(r.balance)}</TableCell>
                        <TableCell className="font-mono text-[10px] uppercase text-muted-foreground">{r.status}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="budget" className="mt-4">
          <Card className="shadow-none">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold tracking-tight">
                Planned vs actual spending
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Period</TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Category</TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Planned</TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Actual</TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Variance</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {budgetRows.map((r) => (
                    <TableRow key={r.budget.id}>
                      <TableCell className="font-mono text-xs text-muted-foreground">{r.budget.period}</TableCell>
                      <TableCell className="font-medium">{r.budget.category}</TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">{fmtGHS(r.budget.planned)}</TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">{fmtGHS(r.actual)}</TableCell>
                      <TableCell className={`font-mono text-xs tabular-nums ${r.remaining < 0 ? "text-expense" : "text-income"}`}>
                        {fmtGHS(r.remaining)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {perms.isAdmin && (
        <Card className="border-dashed shadow-none">
          <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center">
            <CloudUpload className="size-5 text-muted-foreground" />
            <div className="flex-1 space-y-1">
              <p className="text-sm font-medium">
                Upload reports to Google Drive
              </p>
              {drive === undefined ? (
                <p className="text-xs text-muted-foreground">
                  Checking the Google Drive connection…
                </p>
              ) : !drive.configured ? (
                <p className="text-xs text-muted-foreground">
                  Not connected yet — an Administrator needs to add{" "}
                  <span className="font-mono text-[10px] text-foreground">
                    {drive.missingKeys.join(", ")}
                  </span>{" "}
                  in the app Keys tab.
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  The current report is rendered as a PDF and filed in{" "}
                  <span className="font-medium text-foreground">
                    {drive.folderName || drive.folderId || "Steward Reports"}
                  </span>
                  {drive.account ? ` as ${drive.account}` : ""}.
                  {drive.destinationMatchesAccount === false &&
                  drive.destinationEmail
                    ? ` The configured destination (${drive.destinationEmail}) differs from the connected account.`
                    : ""}
                </p>
              )}
              {drive?.lastUpload && (
                <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <span>Last upload:</span>
                  <span className="font-medium text-foreground">
                    {drive.lastUpload.filename}
                  </span>
                  <span>· {format(drive.lastUpload.at, "d MMM yyyy, HH:mm")}</span>
                  {drive.lastUpload.webLink && (
                    <a
                      href={drive.lastUpload.webLink}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                    >
                      open
                      <ExternalLink className="size-3" />
                    </a>
                  )}
                </p>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={handleDriveUpload}
              disabled={uploading || !drive?.configured}
              title={
                drive?.configured
                  ? "Upload the current report as a PDF"
                  : "Connect Google Drive in Admin & Settings first"
              }
            >
              {uploading ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : (
                <Download className="mr-2 size-4" />
              )}
              {uploading ? "Uploading…" : "Upload to Google Drive"}
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
