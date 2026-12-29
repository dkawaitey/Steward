import { format } from "date-fns";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  BarChart3,
  BookOpenText,
  ChevronRight,
  Plus,
  ReceiptText,
  Scale,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
  WalletCards,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Link, useNavigate } from "react-router";
import { PageLoading } from "@/components/page-loading";
import { StatCard } from "@/components/stat-card";
import { TransactionDetail } from "@/components/transaction-detail";
import { TransactionForm } from "@/components/transaction-form";
import { TransactionTable } from "@/components/transaction-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { useCollection } from "@/hooks/use-collection";
import { useMembers } from "@/hooks/use-members";
import { usePermissions } from "@/hooks/use-permissions";
import { useSettings } from "@/hooks/use-settings";
import {
  useActiveTransactions,
  useTransactionsLoaded,
} from "@/hooks/use-transactions";
import { fmtCompact, fmtGHS } from "@/lib/currency";
import { firstName } from "@/lib/names";
import {
  type Budget,
  type DuesPayment,
  type Receipt,
  type Submission,
  type Transaction,
  type TransactionType,
} from "@/lib/db";
import {
  classDuesSummaries,
  currentPeriod,
  periodLabel,
  periodShort,
} from "@/lib/dues";
import { cn } from "@/lib/utils";

interface FormState {
  open: boolean;
  type: TransactionType;
  transaction: Transaction | null;
}

function lastSixMonths(): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push({ key: format(d, "yyyy-MM"), label: format(d, "MMM") });
  }
  return out;
}

function ChartTooltip(props: {
  active?: boolean;
  label?: string;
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
        <p
          key={entry.name}
          className="tabular-nums"
          style={{ color: entry.color }}
        >
          {entry.name}: {fmtGHS(Math.round((entry.value ?? 0) * 100))}
        </p>
      ))}
    </div>
  );
}

function AttentionRow({
  to,
  icon: Icon,
  label,
  hint,
  value,
  tone,
}: {
  to: string;
  icon: typeof AlertTriangle;
  label: string;
  hint: string;
  value: string;
  tone: "warning" | "expense" | "income";
}) {
  const badgeTone =
    tone === "expense"
      ? "border-expense/25 bg-expense/10 text-expense"
      : tone === "warning"
        ? "border-warning/25 bg-warning/10 text-warning"
        : "border-income/25 bg-income/10 text-income";
  return (
    <Link
      to={to}
      className="group flex items-center gap-3 px-5 py-3.5 transition-colors hover:bg-secondary/40"
    >
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-lg border",
          badgeTone,
        )}
      >
        <Icon className="size-4" strokeWidth={1.75} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{label}</span>
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
          {hint}
        </span>
      </span>
      <span
        className={cn(
          "shrink-0 font-mono text-sm font-semibold tabular-nums",
          tone === "expense"
            ? "text-expense"
            : tone === "warning"
              ? "text-warning"
              : "text-income",
        )}
      >
        {value}
      </span>
      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
    </Link>
  );
}

export default function Overview() {
  const loaded = useTransactionsLoaded();
  const active = useActiveTransactions();
  const settings = useSettings();
  const members = useMembers();
  const perms = usePermissions();
  const period = currentPeriod();

  const { records: payments } = useCollection<DuesPayment>("dues");
  const { records: submissions } = useCollection<Submission>("submissions");
  const { records: budgets } = useCollection<Budget>("budgets");
  const { records: receipts } = useCollection<Receipt>("receipts");

  const [form, setForm] = useState<FormState>({
    open: false,
    type: "income",
    transaction: null,
  });
  const [detail, setDetail] = useState<Transaction | null>(null);

  const stats = useMemo(() => {
    const monthKey = format(new Date(), "yyyy-MM");
    let income = 0;
    let expenses = 0;
    let incomeMonth = 0;
    let expenseMonth = 0;
    for (const t of active) {
      if (t.type === "income") {
        income += t.amount;
        if (t.date.startsWith(monthKey)) incomeMonth += t.amount;
      } else {
        expenses += t.amount;
        if (t.date.startsWith(monthKey)) expenseMonth += t.amount;
      }
    }
    return {
      income,
      expenses,
      incomeMonth,
      expenseMonth,
      balance: income - expenses,
      netMonth: incomeMonth - expenseMonth,
    };
  }, [active]);

  const scopedMembers = useMemo(
    () => members.filter((m) => perms.inScope(m.className)),
    [members, perms],
  );
  const classRows = useMemo(
    () => classDuesSummaries(scopedMembers, payments, period, settings),
    [scopedMembers, payments, period, settings],
  );
  const duesTotals = useMemo(() => {
    const expected = classRows.reduce((s, c) => s + c.expected, 0);
    const collected = classRows.reduce((s, c) => s + c.collected, 0);
    const activeMembers = classRows.reduce((s, c) => s + c.activeMembers, 0);
    return {
      expected,
      collected,
      outstanding: expected - collected,
      activeMembers,
      rate: expected > 0 ? Math.round((collected / expected) * 100) : 0,
    };
  }, [classRows]);

  const pending = useMemo(
    () =>
      submissions.filter(
        (s) =>
          s.deletedAt === null &&
          s.status === "Submitted" &&
          perms.inScope(s.className),
      ).length,
    [submissions, perms],
  );

  const budgetAlerts = useMemo(
    () =>
      budgets.filter((b) => {
        if (b.deletedAt !== null) return false;
        const actual = active
          .filter(
            (t) =>
              t.type === "expense" &&
              t.category === b.category &&
              t.date.startsWith(b.period),
          )
          .reduce((s, t) => s + t.amount, 0);
        return actual > b.planned;
      }).length,
    [budgets, active],
  );

  const budgetRows = useMemo(() => {
    return budgets
      .filter((b) =>
        b.deletedAt !== null
          ? false
          : b.period === String(new Date().getFullYear()),
      )
      .map((b) => {
        const actual = active
          .filter(
            (t) =>
              t.type === "expense" &&
              t.category === b.category &&
              t.date.startsWith(b.period),
          )
          .reduce((s, t) => s + t.amount, 0);
        return { budget: b, actual };
      })
      .filter((r) => r.budget.planned > 0)
      .sort((a, b) => b.actual / b.budget.planned - a.actual / a.budget.planned)
      .slice(0, 5);
  }, [budgets, active]);

  const chartData = useMemo(() => {
    const rows = lastSixMonths().map((m) => ({ ...m, income: 0, expenses: 0 }));
    for (const t of active) {
      const row = rows.find((r) => r.key === t.date.slice(0, 7));
      if (!row) continue;
      if (t.type === "income") row.income += t.amount / 100;
      else row.expenses += t.amount / 100;
    }
    return rows;
  }, [active]);

  const recent = useMemo(() => active.slice(0, 6), [active]);
  const recentReceipts = useMemo(
    () =>
      receipts
        .filter((r) => r.deletedAt === null)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 5),
    [receipts],
  );
  const isEmpty = active.length === 0;
  const navigate = useNavigate();

  // Roles without ledger reach (a Member, or a Class Leader who is not also a
  // finance officer) never subscribe to transactions in DataBridge, so waiting
  // on that store would leave the page on a loading skeleton forever.
  const ledgerVisible = perms.canView("treasury");
  if (ledgerVisible && !loaded) return <PageLoading />;

  // No treasury reach? The home screen is the class-scoped dues summary — the
  // ministry dashboard would be empty figures they are not permitted to see.
  if (!ledgerVisible) {
    const className = perms.classScope ?? "your class";
    const activeMembers = duesTotals.activeMembers;
    const isLeader = perms.effectiveIsClassLeader;
    return (
      <div className="flex flex-col gap-6">
        <div>
          <p className="eyebrow">
            {periodLabel(period)} · {isLeader ? "Class treasury" : "My dues"}
          </p>
          <h1 className="mt-2.5 text-[26px] leading-none font-semibold tracking-tight sm:text-[30px]">
            {isLeader ? `${className} Class` : `My Class · ${className}`}
          </h1>
        </div>

        <Card className="glass-card relative overflow-hidden border-0 pt-0">
          <div
            aria-hidden
            className="engraved pointer-events-none absolute inset-0 opacity-40"
          />
          <CardContent className="relative flex flex-col gap-5 p-5 sm:p-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="eyebrow">Collected this month</p>
                <p className="mt-2 font-mono text-[30px] leading-none font-semibold tracking-tight tabular-nums text-income sm:text-[36px]">
                  {fmtGHS(duesTotals.collected)}
                </p>
              </div>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                of {fmtGHS(duesTotals.expected)} expected
              </span>
            </div>
            <div>
              <Progress
                value={Math.min(100, duesTotals.rate)}
                className={cn(
                  "h-2",
                  duesTotals.rate >= 90 && "[&>div]:bg-income",
                  duesTotals.rate >= 50 &&
                    duesTotals.rate < 90 &&
                    "[&>div]:bg-warning",
                  duesTotals.rate < 50 && "[&>div]:bg-expense",
                )}
              />
              <p className="mt-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                {duesTotals.rate}% collection · {activeMembers} active{" "}
                {activeMembers === 1 ? "member" : "members"}
              </p>
            </div>
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2 sm:gap-4">
          <StatCard
            label="Expected"
            value={fmtGHS(duesTotals.expected)}
            hint={`${activeMembers} active members`}
            icon={WalletCards}
          />
          <StatCard
            label="Outstanding"
            value={fmtGHS(duesTotals.outstanding)}
            tone={duesTotals.outstanding > 0 ? "expense" : "income"}
            icon={AlertTriangle}
          />
          {isLeader && (
            <StatCard
              label="Pending submissions"
              value={String(pending)}
              tone={pending > 0 ? "warning" : "income"}
              icon={Scale}
            />
          )}
        </div>

        <Card className="shadow-none">
          <CardContent className="flex flex-col gap-3 p-5">
            <p className="text-sm text-muted-foreground">
              {isLeader
                ? `Record the month's dues, then submit the collection to the Treasurer.`
                : "Pay any outstanding balance to your Class Leader."}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="sm">
                <Link to="/dashboard/dues">
                  {isLeader ? "Open dues ledger" : "Open class dues ledger"}
                </Link>
              </Button>
              {isLeader && (
                <Button asChild size="sm">
                  <Link to="/dashboard/submissions">Submit collection</Link>
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">{format(new Date(), "EEEE, d MMMM yyyy")}</p>
          <h1 className="mt-2.5 text-[22px] leading-tight font-semibold tracking-tight sm:text-[30px] sm:leading-none">
            {firstName(perms.linkedMember?.name)
              ? `Welcome back, ${firstName(perms.linkedMember?.name)}.`
              : "Welcome back."}
          </h1>
          <p className="mt-1.5 font-display text-xs italic text-muted-foreground sm:text-[13px]">
            The Lord&apos;s faithful steward
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              setForm({ open: true, type: "expense", transaction: null })
            }
          >
            <ArrowUpFromLine className="mr-2 size-4" />
            Record expense
          </Button>
          <Button
            type="button"
            onClick={() =>
              setForm({ open: true, type: "income", transaction: null })
            }
          >
            <Plus className="mr-2 size-4" />
            Record income
          </Button>
        </div>
      </div>

      {/* Balance hero: the single number the treasurer opens the app for,
          with this month's flow beside it. */}
      <Card className="glass-card relative overflow-hidden border-0 pt-0">
        <div
          aria-hidden
          className="engraved pointer-events-none absolute inset-0 opacity-40"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute -top-24 -right-16 size-64 rounded-full bg-brass/10 blur-3xl"
        />
        <CardContent className="relative grid gap-6 p-5 sm:p-6 lg:grid-cols-[1.1fr_1fr] lg:items-center">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-lg border border-brass/30 bg-brass/10 text-brass">
                <Wallet className="size-4" strokeWidth={1.75} />
              </span>
              <p className="eyebrow">Current balance</p>
            </div>
            <p
              className={cn(
                "mt-4 truncate font-mono text-[32px] leading-none font-semibold tracking-tight tabular-nums sm:text-[42px]",
                stats.balance < 0 ? "text-expense" : "text-foreground",
              )}
            >
              {fmtGHS(stats.balance)}
            </p>
            <p className="mt-2.5 text-xs text-muted-foreground">
              {isEmpty
                ? "No ledger entries yet"
                : `${active.length} ledger ${active.length === 1 ? "entry" : "entries"} · ${format(new Date(), "MMMM yyyy")}`}
            </p>
            <div className="mt-5">
              <Button asChild variant="outline" size="sm">
                <Link to="/dashboard/ledger">
                  Open ledger
                  <ChevronRight className="ml-1 size-3.5" />
                </Link>
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-3">
            <Link
              to="/dashboard/income"
              className="group rounded-xl border border-border/70 bg-card/60 p-3 transition-colors hover:border-income/40 hover:bg-income/5"
            >
              <div className="flex items-center gap-1.5">
                <ArrowDownToLine
                  className="size-3.5 text-income"
                  strokeWidth={1.75}
                />
                <span className="eyebrow">Income · {format(new Date(), "MMM")}</span>
              </div>
              <p className="mt-2 truncate font-mono text-base font-semibold tabular-nums text-income sm:text-lg">
                {fmtGHS(stats.incomeMonth)}
              </p>
            </Link>
            <Link
              to="/dashboard/expenses"
              className="group rounded-xl border border-border/70 bg-card/60 p-3 transition-colors hover:border-expense/40 hover:bg-expense/5"
            >
              <div className="flex items-center gap-1.5">
                <ArrowUpFromLine
                  className="size-3.5 text-expense"
                  strokeWidth={1.75}
                />
                <span className="eyebrow">
                  Expenses · {format(new Date(), "MMM")}
                </span>
              </div>
              <p className="mt-2 truncate font-mono text-base font-semibold tabular-nums text-expense sm:text-lg">
                {fmtGHS(stats.expenseMonth)}
              </p>
            </Link>
            <Link
              to="/dashboard/ledger"
              className="group rounded-xl border border-border/70 bg-card/60 p-3 transition-colors hover:border-primary/40 hover:bg-primary/5"
            >
              <div className="flex items-center gap-1.5">
                {stats.netMonth < 0 ? (
                  <TrendingDown
                    className="size-3.5 text-expense"
                    strokeWidth={1.75}
                  />
                ) : (
                  <TrendingUp
                    className="size-3.5 text-primary"
                    strokeWidth={1.75}
                  />
                )}
                <span className="eyebrow">Net · {format(new Date(), "MMM")}</span>
              </div>
              <p
                className={cn(
                  "mt-2 truncate font-mono text-base font-semibold tabular-nums sm:text-lg",
                  stats.netMonth < 0 ? "text-expense" : "text-foreground",
                )}
              >
                {stats.netMonth < 0 ? "-" : "+"}
                {fmtGHS(Math.abs(stats.netMonth))}
              </p>
            </Link>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="shadow-none xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 px-6 pb-2">
            <div className="flex items-center gap-2">
              <WalletCards
                className="size-4 text-primary"
                strokeWidth={1.75}
              />
              <h2 className="text-sm font-semibold tracking-tight">
                Dues collection
              </h2>
              <span className="rounded-full border border-border/70 bg-secondary/50 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                {periodLabel(period)}
              </span>
            </div>
            <Link
              to="/dashboard/dues"
              className="font-mono text-[10px] uppercase tracking-wider text-primary hover:underline"
            >
              dues →
            </Link>
          </div>
          <CardContent className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-3">
              <Link
                to="/dashboard/dues"
                className="rounded-xl border border-border/70 bg-secondary/25 p-3 transition-colors hover:border-primary/35 hover:bg-secondary/50"
              >
                <p className="eyebrow">Expected</p>
                <p className="mt-2 truncate font-mono text-base font-semibold tabular-nums sm:text-lg">
                  {fmtGHS(duesTotals.expected)}
                </p>
              </Link>
              <Link
                to="/dashboard/dues?status=Paid"
                className="rounded-xl border border-border/70 bg-secondary/25 p-3 transition-colors hover:border-income/35 hover:bg-income/5"
              >
                <p className="eyebrow">Collected</p>
                <p className="mt-2 truncate font-mono text-base font-semibold tabular-nums text-income sm:text-lg">
                  {fmtGHS(duesTotals.collected)}
                </p>
              </Link>
              <Link
                to="/dashboard/dues?status=Owing"
                className="rounded-xl border border-border/70 bg-secondary/25 p-3 transition-colors hover:border-expense/35 hover:bg-expense/5"
              >
                <p className="eyebrow">Outstanding</p>
                <p
                  className={cn(
                    "mt-2 truncate font-mono text-base font-semibold tabular-nums sm:text-lg",
                    duesTotals.outstanding > 0
                      ? "text-expense"
                      : "text-income",
                  )}
                >
                  {fmtGHS(duesTotals.outstanding)}
                </p>
              </Link>
            </div>
            <div>
              <Progress
                value={Math.min(100, duesTotals.rate)}
                className={cn(
                  "h-2",
                  duesTotals.rate >= 90 && "[&>div]:bg-income",
                  duesTotals.rate >= 50 &&
                    duesTotals.rate < 90 &&
                    "[&>div]:bg-warning",
                  duesTotals.rate < 50 && "[&>div]:bg-expense",
                )}
              />
              <p className="mt-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                {duesTotals.rate}% of expected · {duesTotals.activeMembers}{" "}
                active {duesTotals.activeMembers === 1 ? "member" : "members"}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="gap-0 overflow-hidden py-0 shadow-none">
          <div className="flex items-center gap-2 px-5 pt-4 pb-3">
            <AlertTriangle className="size-4 text-warning" strokeWidth={1.75} />
            <h2 className="text-sm font-semibold tracking-tight">
              Needs attention
            </h2>
          </div>
          <div className="divide-y border-t">
            <AttentionRow
              to="/dashboard/submissions?status=Submitted"
              icon={Scale}
              label="Pending submissions"
              hint={
                pending === 0
                  ? "Nothing waiting for review"
                  : "Waiting for review"
              }
              value={String(pending)}
              tone={pending > 0 ? "warning" : "income"}
            />
            <AttentionRow
              to="/dashboard/budget"
              icon={Wallet}
              label="Budget alerts"
              hint={
                budgetAlerts === 0
                  ? "All categories within plan"
                  : "Categories over budget"
              }
              value={String(budgetAlerts)}
              tone={budgetAlerts > 0 ? "expense" : "income"}
            />
          </div>
        </Card>
      </div>

      {isEmpty ? (
        <Card className="relative overflow-hidden shadow-none">
          <div
            aria-hidden
            className="engraved pointer-events-none absolute inset-0 opacity-30"
          />
          <CardContent className="relative flex flex-col items-center gap-4 px-6 py-16 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl border border-brass/25 bg-brass/10">
              <BookOpenText className="size-5 text-brass" strokeWidth={1.6} />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-xl font-semibold tracking-tight">
                The ledger is empty
              </h2>
              <p className="mx-auto max-w-sm text-sm leading-6 text-muted-foreground">
                Record the first entry to open the books for this ministry.
              </p>
            </div>
            <div className="mt-1 flex flex-wrap justify-center gap-2">
              <Button
                type="button"
                onClick={() =>
                  setForm({ open: true, type: "income", transaction: null })
                }
              >
                <Plus className="mr-2 size-4" />
                Record first income
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setForm({ open: true, type: "expense", transaction: null })
                }
              >
                <ArrowUpFromLine className="mr-2 size-4" />
                Record an expense
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-6 xl:grid-cols-2">
            <Card className="shadow-none">
              <div className="flex items-center justify-between gap-3 px-6 pb-2">
                <div className="flex items-center gap-2">
                  <BarChart3
                    className="size-4 text-primary"
                    strokeWidth={1.75}
                  />
                  <h2 className="text-sm font-semibold tracking-tight">
                    Income vs Expenses
                  </h2>
                </div>
                <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  last 6 months
                </span>
              </div>
              <CardContent>
                <div className="h-52 w-full min-w-0 overflow-hidden sm:h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={chartData}
                      margin={{ top: 8, right: 4, left: -8, bottom: 0 }}
                      barGap={4}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke="var(--border)"
                        vertical={false}
                      />
                      <XAxis
                        dataKey="label"
                        tickLine={false}
                        axisLine={false}
                        tick={{
                          fontSize: 11,
                          fontFamily: "var(--font-mono)",
                          fill: "var(--muted-foreground)",
                        }}
                      />
                      <YAxis
                        tickLine={false}
                        axisLine={false}
                        width={40}
                        tickFormatter={(value: number) =>
                          fmtCompact(value * 100)
                        }
                        tick={{
                          fontSize: 10,
                          fontFamily: "var(--font-mono)",
                          fill: "var(--muted-foreground)",
                        }}
                      />
                      <Tooltip
                        content={<ChartTooltip />}
                        cursor={{
                          fill: "color-mix(in srgb, var(--primary) 10%, transparent)",
                        }}
                      />
                      <Bar
                        dataKey="income"
                        name="Income"
                        fill="var(--chart-1)"
                        radius={[4, 4, 0, 0]}
                      />
                      <Bar
                        dataKey="expenses"
                        name="Expenses"
                        fill="var(--chart-2)"
                        radius={[4, 4, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            <Card
              className="cursor-pointer shadow-none transition-shadow hover:shadow-md"
              onClick={() => navigate("/dashboard/dues")}
            >
              <div className="flex items-center justify-between gap-3 px-6 pb-2">
                <div className="flex items-center gap-2">
                  <Users className="size-4 text-primary" strokeWidth={1.75} />
                  <h2 className="text-sm font-semibold tracking-tight">
                    Class collection performance
                  </h2>
                </div>
                <Link
                  to="/dashboard/dues"
                  className="font-mono text-[10px] uppercase tracking-wider text-primary hover:underline"
                >
                  dues →
                </Link>
              </div>
              <CardContent className="flex flex-col gap-4">
                {classRows.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    No classes with members yet.
                  </p>
                ) : (
                  classRows.map((c) => (
                    <div key={c.className}>
                      <div className="mb-1 flex flex-col gap-0.5 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                        <span className="font-medium">{c.className}</span>
                        <span className="font-mono text-[11px] tabular-nums text-muted-foreground sm:text-xs">
                          {fmtGHS(c.collected)} / {fmtGHS(c.expected)} ·{" "}
                          {c.percentage}%
                        </span>
                      </div>
                      <Progress
                        value={c.percentage}
                        className={cn(
                          "h-2",
                          c.percentage >= 90 && "[&>div]:bg-income",
                          c.percentage >= 50 &&
                            c.percentage < 90 &&
                            "[&>div]:bg-warning",
                          c.percentage < 50 && "[&>div]:bg-expense",
                        )}
                      />
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          {/* Transactions and receipts share one card as tabs — the same
              “what just happened” question, two views of it. */}
          <Card className="gap-3 shadow-none">
            <Tabs defaultValue="transactions" className="gap-2">
              {/* Plain row rather than CardHeader: its base classes are a grid,
                  so flex utilities there are ignored and the tabs stack. */}
              <div className="flex flex-col gap-2.5 px-6 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="text-sm font-semibold tracking-tight">
                  Recent activity
                </h2>
                <TabsList className="h-8 w-full sm:w-auto">
                  <TabsTrigger value="transactions" className="text-xs">
                    Transactions
                  </TabsTrigger>
                  <TabsTrigger value="receipts" className="text-xs">
                    Receipts
                  </TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="transactions" className="mt-0">
                <CardContent className="p-0">
                  {/* Phones get a compact list: the seven-column ledger table
                      needs a sideways scroll that reads as a broken layout on
                      a narrow screen. */}
                  <div className="sm:hidden">
                    {recent.length === 0 ? (
                      <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                        No records yet
                      </p>
                    ) : (
                      <ul className="divide-y">
                        {recent.map((t) => (
                          <li key={t.id}>
                            <button
                              type="button"
                              onClick={() => setDetail(t)}
                              className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-secondary/50"
                            >
                              <span
                                aria-hidden
                                className={cn(
                                  "mt-1.5 size-1.5 shrink-0 rounded-full",
                                  t.type === "income"
                                    ? "bg-income"
                                    : "bg-expense",
                                )}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium">
                                  {t.counterparty}
                                </span>
                                <span className="mt-0.5 block truncate font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
                                  {t.category} · {t.reference}
                                </span>
                              </span>
                              <span
                                className={cn(
                                  "shrink-0 font-mono text-xs font-medium tabular-nums",
                                  t.type === "income"
                                    ? "text-income"
                                    : "text-expense",
                                )}
                              >
                                {t.type === "income" ? "+" : "−"}
                                {fmtGHS(t.amount)}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="hidden sm:block">
                    <TransactionTable
                      transactions={recent}
                      onOpenDetail={setDetail}
                      onEdit={(t) =>
                        setForm({ open: true, type: t.type, transaction: t })
                      }
                      emptyTitle="No records yet"
                    />
                  </div>
                </CardContent>
                <div className="border-t px-4 py-2">
                  <Link
                    to="/dashboard/ledger"
                    className="font-mono text-[10px] uppercase tracking-wider text-primary hover:underline"
                  >
                    Open ledger →
                  </Link>
                </div>
              </TabsContent>

              <TabsContent value="receipts" className="mt-0">
                <CardContent className="p-0">
                  {recentReceipts.length === 0 ? (
                    <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                      No receipts yet.
                    </p>
                  ) : (
                    <ul className="divide-y">
                      {recentReceipts.map((r) => (
                        <li key={r.id}>
                          <Link
                            to={`/dashboard/receipts?view=${r.id}`}
                            className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-secondary/50"
                          >
                            <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-primary/30 bg-primary/10 text-primary">
                              <ReceiptText className="size-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium">
                                {r.particulars}
                              </p>
                              <p className="font-mono text-[10px] text-muted-foreground">
                                {r.number} · {r.status}
                              </p>
                            </div>
                            <span className="font-mono text-xs tabular-nums">
                              {fmtGHS(r.amount)}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
                <div className="border-t px-4 py-2">
                  <Link
                    to="/dashboard/receipts"
                    className="font-mono text-[10px] uppercase tracking-wider text-primary hover:underline"
                  >
                    Open receipts →
                  </Link>
                </div>
              </TabsContent>
            </Tabs>
          </Card>

          {budgetRows.length > 0 && (
            <Card
              className="cursor-pointer shadow-none transition-shadow hover:shadow-md"
              onClick={() => navigate("/dashboard/budget")}
            >
              <div className="flex items-center justify-between gap-3 px-6 pb-2">
                <h2 className="text-sm font-semibold tracking-tight">
                  Budget performance · {new Date().getFullYear()}
                </h2>
                <Link
                  to="/dashboard/budget"
                  className="font-mono text-[10px] uppercase tracking-wider text-primary hover:underline"
                >
                  budget →
                </Link>
              </div>
              <CardContent className="flex flex-col gap-3.5">
                {budgetRows.map(({ budget, actual }) => {
                  const pct = Math.min(
                    100,
                    Math.round((actual / budget.planned) * 100),
                  );
                  const over = actual > budget.planned;
                  return (
                    <div key={budget.id}>
                      <div className="mb-1 flex flex-col gap-0.5 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                        <span className="font-medium">
                          {budget.category}
                          <span className="ml-1.5 font-mono text-[10px] text-muted-foreground">
                            {budget.period}
                          </span>
                        </span>
                        <span
                          className={cn(
                            "font-mono text-[11px] tabular-nums sm:text-xs",
                            over ? "text-expense" : "text-muted-foreground",
                          )}
                        >
                          {fmtGHS(actual)} / {fmtGHS(budget.planned)} · {pct}%
                          {over && " · OVER"}
                        </span>
                      </div>
                      <Progress
                        value={pct}
                        className={cn(
                          "h-1.5",
                          over
                            ? "[&>div]:bg-expense"
                            : pct >= 90
                              ? "[&>div]:bg-warning"
                              : "[&>div]:bg-income",
                        )}
                      />
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}
        </>
      )}

      <TransactionForm
        open={form.open}
        onOpenChange={(open) => setForm((f) => ({ ...f, open }))}
        type={form.type}
        transaction={form.transaction}
        active={active}
        defaultRecordedBy={perms.identityFullName}
      />

      <TransactionDetail
        transaction={detail}
        onClose={() => setDetail(null)}
        onEdit={(t) => {
          setDetail(null);
          setForm({ open: true, type: t.type, transaction: t });
        }}
        currentUser={perms.identityName}
      />
    </div>
  );
}
