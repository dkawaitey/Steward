import { format } from "date-fns";
import { History, RotateCcw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/lib/error-messages";

import { PageLoading } from "@/components/page-loading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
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
import { useAllMembers } from "@/hooks/use-members";
import { usePermissions } from "@/hooks/use-permissions";
import { useTransactions } from "@/hooks/use-transactions";
import { fmtGHS } from "@/lib/currency";
import {
  purgeBudget,
  purgeDuesPayment,
  purgeMember,
  purgeReceipt,
  purgeSubmission,
  purgeTransaction,
  restoreBudget,
  restoreDuesPayment,
  restoreMember,
  restoreReceipt,
  restoreSubmission,
  restoreTransaction,
  type AuditEntry,
  type Budget,
  type DuesPayment,
  type Receipt,
  type Submission,
} from "@/lib/db";

type BinItem = {
  id: string;
  category: string;
  label: string;
  amount?: number;
  deletedAt: number;
  deletedBy?: string;
  reason?: string;
};

const CATEGORY_TONE: Record<string, string> = {
  Members: "border-border bg-muted text-muted-foreground",
  Dues: "border-warning/40 bg-warning/10 text-warning",
  Income: "border-income/30 bg-income/10 text-income",
  Expenses: "border-expense/40 bg-expense/10 text-expense",
  Budgets: "border-border bg-muted text-muted-foreground",
  Submissions: "border-warning/40 bg-warning/10 text-warning",
  Receipts: "border-border bg-muted text-muted-foreground",
};

export default function RecycleBinPage() {
  const perms = usePermissions();
  const allMembers = useAllMembers();
  const rawTx = useTransactions();
  const { records: dues, loaded: duesLoaded } =
    useCollection<DuesPayment>("dues");
  const { records: subs, loaded: subsLoaded } =
    useCollection<Submission>("submissions");
  const { records: budgets, loaded: budgetsLoaded } =
    useCollection<Budget>("budgets");
  const { records: receipts, loaded: receiptsLoaded } =
    useCollection<Receipt>("receipts");
  const { records: audit, loaded: auditLoaded } =
    useCollection<AuditEntry>("audit");

  const [categoryFilter, setCategoryFilter] = useState("all");
  const [purgeTarget, setPurgeTarget] = useState<BinItem | null>(null);

  const auditByRecord = useMemo(() => {
    const map = new Map<string, AuditEntry>();
    for (const entry of audit) {
      if (!entry.recordId) continue;
      if (
        entry.action.toLowerCase().includes("deleted") &&
        !entry.action.toLowerCase().includes("restored")
      ) {
        map.set(entry.recordId, entry);
      }
    }
    return map;
  }, [audit]);

  const items = useMemo(() => {
    const out: BinItem[] = [];
    for (const m of allMembers) {
      if (m.deletedAt === null) continue;
      out.push({
        id: m.id,
        category: "Members",
        label: `${m.name} · ${m.memberId}`,
        deletedAt: m.deletedAt,
      });
    }
    for (const t of rawTx) {
      if (t.deletedAt === null) continue;
      out.push({
        id: t.id,
        category: t.type === "income" ? "Income" : "Expenses",
        label: `${t.reference} · ${t.category} · ${t.counterparty}`,
        amount: t.amount,
        deletedAt: t.deletedAt,
      });
    }
    for (const d of dues) {
      if (d.deletedAt === null) continue;
      const member = allMembers.find((m) => m.id === d.memberId);
      out.push({
        id: d.id,
        category: "Dues",
        label: `${member?.name ?? "Member"} · ${d.period} · ${fmtGHS(d.amountPaid)}`,
        amount: d.amountPaid,
        deletedAt: d.deletedAt,
      });
    }
    for (const s of subs) {
      if (s.deletedAt === null) continue;
      out.push({
        id: s.id,
        category: "Submissions",
        label: `${s.className} · ${s.period} · ${s.status}`,
        amount: s.submittedAmount,
        deletedAt: s.deletedAt,
      });
    }
    for (const b of budgets) {
      if (b.deletedAt === null) continue;
      out.push({
        id: b.id,
        category: "Budgets",
        label: `${b.category} · ${b.period}`,
        amount: b.planned,
        deletedAt: b.deletedAt,
      });
    }
    for (const r of receipts) {
      if (r.deletedAt === null) continue;
      out.push({
        id: r.id,
        category: "Receipts",
        label: `${r.number} · ${r.type} · ${r.particulars}`,
        amount: r.amount,
        deletedAt: r.deletedAt,
      });
    }
    return out
      .map((item) => {
        const entry = auditByRecord.get(item.id);
        return {
          ...item,
          deletedBy: entry?.actorName ?? "—",
          reason: entry?.reason ?? undefined,
        };
      })
      .filter((i) => categoryFilter === "all" || i.category === categoryFilter)
      .sort((a, b) => b.deletedAt - a.deletedAt);
  }, [allMembers, rawTx, dues, subs, budgets, receipts, auditByRecord, categoryFilter]);

  const actor = {
    name: perms.identityName,
    email: perms.identityEmail,
    memberId: perms.linkedMember?.id ?? null,
  };

  const handleRestore = async (item: BinItem) => {
    try {
      switch (item.category) {
        case "Members":
          await restoreMember(item.id, actor);
          break;
        case "Income":
        case "Expenses":
          await restoreTransaction(item.id, actor);
          break;
        case "Dues":
          await restoreDuesPayment(item.id, actor);
          break;
        case "Submissions":
          await restoreSubmission(item.id, actor);
          break;
        case "Budgets":
          await restoreBudget(item.id, actor);
          break;
        case "Receipts":
          await restoreReceipt(item.id, actor);
          break;
      }
      toast.success("Record restored", {
        description: `${item.label} is back in its original module.`,
      });
    } catch (error) {
      toastFailure(error, "Restoring a recycled record");
    }
  };

  const handlePurge = async () => {
    if (!purgeTarget) return;
    try {
      switch (purgeTarget.category) {
        case "Members":
          await purgeMember(purgeTarget.id, actor);
          break;
        case "Income":
        case "Expenses":
          await purgeTransaction(purgeTarget.id, actor);
          break;
        case "Dues":
          await purgeDuesPayment(purgeTarget.id, actor);
          break;
        case "Submissions":
          await purgeSubmission(purgeTarget.id, actor);
          break;
        case "Budgets":
          await purgeBudget(purgeTarget.id, actor);
          break;
        case "Receipts":
          await purgeReceipt(purgeTarget.id, actor);
          break;
      }
      toast.success("Permanently deleted", {
        description: `${purgeTarget.label} can no longer be recovered.`,
      });
      setPurgeTarget(null);
    } catch (error) {
      toastFailure(error, "Permanently deleting a recycled record");
    }
  };

  const loaded = duesLoaded && subsLoaded && budgetsLoaded && receiptsLoaded && auditLoaded;

  if (!loaded) return <PageLoading />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Recycle Bin</h1>
        </div>
        <Select value={categoryFilter} onValueChange={setCategoryFilter}>
          <SelectTrigger className="w-full sm:w-44">
            <SelectValue placeholder="Category" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            <SelectItem value="Members">Members</SelectItem>
            <SelectItem value="Dues">Dues</SelectItem>
            <SelectItem value="Income">Income</SelectItem>
            <SelectItem value="Expenses">Expenses</SelectItem>
            <SelectItem value="Budgets">Budgets</SelectItem>
            <SelectItem value="Submissions">Submissions</SelectItem>
            <SelectItem value="Receipts">Receipts</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Card className="shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold tracking-tight">
            {items.length} deleted record{items.length === 1 ? "" : "s"}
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
                  Record
                </TableHead>
                <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Deleted
                </TableHead>
                <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  By
                </TableHead>
                <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Actions
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-10 text-center">
                    <Empty className="py-4">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <History className="size-5" />
                        </EmptyMedia>
                        <EmptyTitle className="font-mono text-sm uppercase tracking-wide">
                          Recycle bin is empty
                        </EmptyTitle>
                        <EmptyDescription>
                          Deleted records appear here and stay recoverable until
                          an administrator permanently deletes them.
                        </EmptyDescription>
                      </EmptyHeader>
                    </Empty>
                  </TableCell>
                </TableRow>
              ) : (
                items.map((item) => (
                  <TableRow key={`${item.category}-${item.id}`}>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={`font-mono text-[10px] uppercase ${CATEGORY_TONE[item.category] ?? ""}`}
                      >
                        {item.category}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-[280px]">
                      <div className="max-w-[280px] truncate font-medium">
                        {item.label}
                      </div>
                      {item.reason && (
                        <p className="truncate text-xs text-muted-foreground">
                          {item.reason}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {format(new Date(item.deletedAt), "dd MMM yyyy · HH:mm")}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {item.deletedBy}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 font-mono text-xs"
                          disabled={!perms.hasAdminReach}
                          onClick={() => handleRestore(item)}
                          title={
                            perms.hasAdminReach
                              ? "Restore"
                              : "Only administrators can restore"
                          }
                        >
                          <RotateCcw className="mr-1 size-3" />
                          restore
                        </Button>
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 font-mono text-xs text-expense"
                              disabled={!perms.hasAdminReach}
                            >
                              <Trash2 className="mr-1 size-3" />
                              purge
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle className="font-mono">
                                Permanently delete this record?
                              </AlertDialogTitle>
                              <AlertDialogDescription>
                                “{item.label}” will be erased forever and can
                                never be recovered. The action is recorded in
                                the audit log.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel disabled={!perms.hasAdminReach}>
                                Cancel
                              </AlertDialogCancel>
                              <AlertDialogAction
                                onClick={() => setPurgeTarget(item)}
                                className="bg-destructive text-white hover:bg-destructive/90"
                              >
                                Permanently delete
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <AlertDialog
        open={!!purgeTarget}
        onOpenChange={(o) => !o && setPurgeTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="font-mono">
              Confirm permanent deletion
            </AlertDialogTitle>
            <AlertDialogDescription>
              This is the final confirmation. Clicking delete erases the record
              from the shared ledger permanently.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handlePurge}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              Delete forever
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
