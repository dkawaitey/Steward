import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { ExportButtons } from "@/components/export-buttons";
import { PageLoading } from "@/components/page-loading";
import { StatCard } from "@/components/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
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
import { useCollection } from "@/hooks/use-collection";
import { usePermissions } from "@/hooks/use-permissions";
import { useSettings } from "@/hooks/use-settings";
import { useActiveTransactions } from "@/hooks/use-transactions";
import { fmtGHS } from "@/lib/currency";
import {
  createBudget,
  deleteBudget,
  updateBudget,
  type Budget,
} from "@/lib/db";
import { exportCsv, exportPdf } from "@/lib/export";
import { cn } from "@/lib/utils";

function budgetStatus(planned: number, actual: number): "Within" | "Near" | "Over" {
  if (planned <= 0) return "Over";
  if (actual > planned) return "Over";
  if (actual >= planned * 0.9) return "Near";
  return "Within";
}

function BudgetForm({
  open,
  onOpenChange,
  budget,
  categories,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  budget: Budget | null;
  categories: string[];
  onSaved: () => void;
}) {
  const perms = usePermissions();
  const [saving, setSaving] = useState(false);
  const [period, setPeriod] = useState(String(new Date().getFullYear()));
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [planned, setPlanned] = useState("");

  useEffect(() => {
    if (!open) return;
    if (budget) {
      setPeriod(budget.period);
      setCategory(budget.category);
      setDescription(budget.description);
      setPlanned((budget.planned / 100).toFixed(2));
    } else {
      setPeriod(String(new Date().getFullYear()));
      setCategory(categories[0] ?? "");
      setDescription("");
      setPlanned("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, budget]);

  const handleSave = async () => {
    const amount = Math.round(parseFloat(planned || "0") * 100);
    if (Number.isNaN(amount) || amount < 0 || !category || !period.trim()) {
      toast.error("Fill in the period, category and a valid planned amount");
      return;
    }
    setSaving(true);
    try {
      const actor = {
        name: perms.identityName,
        email: perms.identityEmail,
        memberId: perms.linkedMember?.id ?? null,
      };
      if (budget) {
        await updateBudget(
          budget.id,
          { category, description, planned: amount },
          actor,
        );
      } else {
        await createBudget(
          { period: period.trim(), category, description, planned: amount },
          actor,
        );
      }
      toast.success(budget ? "Budget updated" : "Budget created");
      onSaved();
      onOpenChange(false);
    } catch (error) {
      toast.error("Could not save budget", {
        description: error instanceof Error ? error.message : "Unknown error",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-mono">
            {budget ? "Edit budget" : "New budget line"}
          </DialogTitle>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Period
              </Label>
              <Input
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                placeholder="2026"
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Category
              </Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger>
                  <SelectValue placeholder="Select" />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Description
            </Label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What is this budget for?"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Planned amount (GHS)
            </Label>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={planned}
              onChange={(e) => setPlanned(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button type="button" onClick={handleSave} disabled={saving}>
            {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
            {budget ? "Save changes" : "Create budget"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function BudgetPage() {
  const settings = useSettings();
  const perms = usePermissions();
  const transactions = useActiveTransactions();
  const { records: budgets, loaded } = useCollection<Budget>("budgets");
  const [periodFilter, setPeriodFilter] = useState("all");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Budget | null>(null);

  const periods = useMemo(
    () => [...new Set(budgets.map((b) => b.period))].sort().reverse(),
    [budgets],
  );

  const rows = useMemo(() => {
    const visible = budgets.filter(
      (b) =>
        b.deletedAt === null &&
        (periodFilter === "all" || b.period === periodFilter),
    );
    return visible.map((b) => {
      const actual = transactions
        .filter(
          (t) =>
            t.type === "expense" &&
            t.category === b.category &&
            t.date.startsWith(b.period),
        )
        .reduce((sum, t) => sum + t.amount, 0);
      const remaining = b.planned - actual;
      return { budget: b, actual, remaining, status: budgetStatus(b.planned, actual) };
    });
  }, [budgets, transactions, periodFilter]);

  const totals = useMemo(() => {
    const planned = rows.reduce((s, r) => s + r.budget.planned, 0);
    const actual = rows.reduce((s, r) => s + r.actual, 0);
    const over = rows.filter((r) => r.status === "Over").length;
    return { planned, actual, remaining: planned - actual, over };
  }, [rows]);

  const handleDelete = async (budget: Budget) => {
    try {
      await deleteBudget(budget.id, {
        name: perms.identityName,
        email: perms.identityEmail,
        memberId: perms.linkedMember?.id ?? null,
      });
      toast.success("Budget moved to the recycle bin");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete");
    }
  };

  const exportDate = new Date().toISOString().slice(0, 10);
  const exportColumns = [
    "Period",
    "Category",
    "Description",
    "Planned (GHS)",
    "Actual (GHS)",
    "Remaining (GHS)",
    "Status",
  ];
  const exportRows = (list: typeof rows) =>
    list.map((r) => [
      r.budget.period,
      r.budget.category,
      r.budget.description,
      (r.budget.planned / 100).toFixed(2),
      (r.actual / 100).toFixed(2),
      (r.remaining / 100).toFixed(2),
      r.status,
    ]);

  const handleCsv = () => {
    exportCsv(
      `steward-budget-${exportDate}.csv`,
      exportColumns,
      exportRows(rows),
    );
    toast.success("Budget exported as CSV");
  };

  const handlePdf = () => {
    exportPdf({
      filename: `steward-budget-${exportDate}.pdf`,
      title: "Budget performance",
      subtitle: `${rows.length} lines${periodFilter === "all" ? "" : ` · ${periodFilter}`}`,
      columns: exportColumns,
      rows: exportRows(rows),
    });
    toast.success("Budget exported as PDF");
  };

  if (!loaded) return <PageLoading />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Budget</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={periodFilter} onValueChange={setPeriodFilter}>
            <SelectTrigger className="w-40 font-mono text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All periods</SelectItem>
              {periods.map((p) => (
                <SelectItem key={p} value={p}>
                  {p}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <ExportButtons onCsv={handleCsv} onPdf={handlePdf} />
          {perms.canEdit("budget") && (
            <Button
              type="button"
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus className="mr-2 size-4" />
              New budget
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Planned"
          value={fmtGHS(totals.planned)}
          hint={`${rows.length} budget lines`}
        />
        <StatCard
          label="Actual spending"
          value={fmtGHS(totals.actual)}
          tone="expense"
        />
        <StatCard
          label="Remaining"
          value={fmtGHS(totals.remaining)}
          hint={
            totals.over > 0
              ? `${totals.over} line${totals.over === 1 ? "" : "s"} over budget`
              : "All lines within budget"
          }
          tone={totals.remaining < 0 ? "expense" : "income"}
        />
      </div>

      <Card className="shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold tracking-tight">
            Budget lines
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Category
                </TableHead>
                <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Planned
                </TableHead>
                <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Actual
                </TableHead>
                <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Remaining
                </TableHead>
                <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Usage
                </TableHead>
                <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Status
                </TableHead>
                {perms.canEdit("budget") && (
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Actions
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-10 text-center">
                    <Empty className="py-4">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <span className="font-mono text-lg text-muted-foreground">
                            ₵
                          </span>
                        </EmptyMedia>
                        <EmptyTitle className="font-mono text-sm uppercase tracking-wide">
                          No budgets yet
                        </EmptyTitle>
                        <EmptyDescription>
                          Plan annual or monthly budgets per expense category.
                        </EmptyDescription>
                      </EmptyHeader>
                      <EmptyContent>
                        {perms.canEdit("budget") && (
                          <Button
                            type="button"
                            onClick={() => {
                              setEditing(null);
                              setFormOpen(true);
                            }}
                          >
                            Create a budget
                          </Button>
                        )}
                      </EmptyContent>
                    </Empty>
                  </TableCell>
                </TableRow>
              ) : (
                rows.map(({ budget, actual, remaining, status }) => {
                  const pct =
                    budget.planned > 0
                      ? Math.min(100, Math.round((actual / budget.planned) * 100))
                      : 100;
                  return (
                    <TableRow key={budget.id}>
                      <TableCell className="font-medium">
                        {budget.category}
                        <span className="ml-1.5 font-mono text-[10px] text-muted-foreground">
                          {budget.period}
                        </span>
                        {budget.description && (
                          <p className="truncate text-xs text-muted-foreground">
                            {budget.description}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">
                        {fmtGHS(budget.planned)}
                      </TableCell>
                      <TableCell
                        className={cn(
                          "font-mono text-xs tabular-nums",
                          status === "Over"
                            ? "text-expense"
                            : "text-muted-foreground",
                        )}
                      >
                        {fmtGHS(actual)}
                      </TableCell>
                      <TableCell
                        className={cn(
                          "font-mono text-xs tabular-nums",
                          remaining < 0 ? "text-expense" : "text-income",
                        )}
                      >
                        {fmtGHS(remaining)}
                      </TableCell>
                      <TableCell className="w-40">
                        <div className="flex items-center gap-2">
                          <Progress
                            value={pct}
                            className={cn(
                              "h-1.5",
                              status === "Over" && "[&>div]:bg-expense",
                              status === "Near" && "[&>div]:bg-warning",
                              status === "Within" && "[&>div]:bg-income",
                            )}
                          />
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {pct}%
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={cn(
                            "font-mono text-[10px] uppercase",
                            status === "Over" &&
                              "border-expense/40 bg-expense/10 text-expense",
                            status === "Near" &&
                              "border-warning/40 bg-warning/10 text-warning",
                            status === "Within" &&
                              "border-income/30 bg-income/10 text-income",
                          )}
                        >
                          {status === "Within"
                            ? "Within budget"
                            : status === "Near"
                              ? "Near limit"
                              : "Over budget"}
                        </Badge>
                      </TableCell>
                      {perms.canEdit("budget") && (
                        <TableCell>
                          <div className="flex items-center gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 font-mono text-xs"
                              onClick={() => {
                                setEditing(budget);
                                setFormOpen(true);
                              }}
                            >
                              <Pencil className="mr-1 size-3" />
                              edit
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 font-mono text-xs text-expense"
                              onClick={() => handleDelete(budget)}
                            >
                              <Trash2 className="mr-1 size-3" />
                              delete
                            </Button>
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <BudgetForm
        open={formOpen}
        onOpenChange={setFormOpen}
        budget={editing}
        categories={settings.expenseCategories}
        onSaved={() => undefined}
      />
    </div>
  );
}
