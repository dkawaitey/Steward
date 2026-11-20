import { format } from "date-fns";
import {
  History,
  Loader2,
  Plus,
  QrCode,
  ReceiptText,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";

import { ExportButtons } from "@/components/export-buttons";
import { PageLoading } from "@/components/page-loading";
import { ReceiptView } from "@/components/receipt-view";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import { usePermissions } from "@/hooks/use-permissions";
import { useSettings } from "@/hooks/use-settings";
import { useActiveTransactions } from "@/hooks/use-transactions";
import { fmtGHS } from "@/lib/currency";
import {
  cancelReceipt,
  createReceipt,
  deleteReceipt,
  purgeReceipt,
  restoreReceipt,
  type Receipt,
  type Submission,
  type Transaction,
} from "@/lib/db";
import { exportCsv, exportPdf } from "@/lib/export";
import { type ReceiptType } from "@/lib/constants";
import { periodLabel } from "@/lib/dues";
import {
  partitionReceipts,
  type ReceiptSection,
} from "@/lib/receipt-sections";
import { cn } from "@/lib/utils";

export default function ReceiptsPage() {
  const settings = useSettings();
  const perms = usePermissions();
  const transactions = useActiveTransactions();
  const { records: receipts, loaded } = useCollection<Receipt>("receipts");
  const { records: submissions } = useCollection<Submission>("submissions");
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const [tab, setTab] = useState<ReceiptSection>("active");
  const [typeFilter, setTypeFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [viewing, setViewing] = useState<Receipt | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [verifyCode, setVerifyCode] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Receipt | null>(null);
  const [purgeTarget, setPurgeTarget] = useState<Receipt | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const actor = {
    name: perms.identityName,
    email: perms.identityEmail,
    memberId: perms.linkedMember?.id ?? null,
  };

  // Support deep links like /dashboard/receipts?view=<id> (used by the dashboard).
  const viewId = params.get("view");
  useEffect(() => {
    if (!viewId || !loaded) return;
    const target = receipts.find(
      (r) => r.id === viewId && r.deletedAt === null,
    );
    if (target) setViewing(target);
  }, [viewId, loaded, receipts]);

  // Three separate sections live under Receipts: the live ledger, cancelled
  // receipts, and deleted receipts (including ones removed automatically when
  // their transaction was deleted).
  const sections = useMemo(
    () => partitionReceipts(receipts, { query, type: typeFilter }),
    [receipts, typeFilter, query],
  );

  const handleCancel = async (receipt: Receipt) => {
    try {
      await cancelReceipt(receipt.id, actor);
      setViewing({ ...receipt, status: "Cancelled" });
      toast.success("Receipt cancelled", {
        description: "The verification code now returns “Cancelled”.",
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not cancel");
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setBusyId(target.id);
    try {
      await deleteReceipt(target.id, actor);
      toast.success("Receipt deleted", {
        description: `${target.number} is now under Deleted receipts.`,
      });
      setDeleteTarget(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete");
    } finally {
      setBusyId(null);
    }
  };

  const handleRestore = async (receipt: Receipt) => {
    setBusyId(receipt.id);
    try {
      await restoreReceipt(receipt.id, actor);
      toast.success("Receipt restored", {
        description: `${receipt.number} is back in the receipt ledger.`,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not restore");
    } finally {
      setBusyId(null);
    }
  };

  const handlePurge = async () => {
    if (!purgeTarget) return;
    const target = purgeTarget;
    setBusyId(target.id);
    try {
      await purgeReceipt(target.id, actor);
      toast.success("Receipt permanently deleted", {
        description: `${target.number} can no longer be recovered.`,
      });
      setPurgeTarget(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete");
    } finally {
      setBusyId(null);
    }
  };

  const exportDate = new Date().toISOString().slice(0, 10);
  const exportColumns = [
    "Receipt No.",
    "Type",
    "Particulars",
    "Date",
    "Amount (GHS)",
    "Reference",
    "Verification code",
    "Status",
  ];
  const exportRows = (list: Receipt[]) =>
    list.map((r) => [
      r.number,
      r.type,
      r.particulars,
      r.date,
      (r.amount / 100).toFixed(2),
      r.reference,
      r.verificationCode,
      r.status,
    ]);

  const handleCsv = () => {
    exportCsv(
      `steward-receipts-${exportDate}.csv`,
      exportColumns,
      exportRows(sections.active),
    );
    toast.success("Receipts exported as CSV");
  };

  const handlePdf = () => {
    exportPdf({
      filename: `steward-receipts-${exportDate}.pdf`,
      title: "Receipt ledger",
      subtitle: `${sections.active.length} receipts${typeFilter === "all" ? "" : ` · ${typeFilter}`}`,
      columns: exportColumns,
      rows: exportRows(sections.active),
    });
    toast.success("Receipts exported as PDF");
  };

  if (!loaded) return <PageLoading />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Receipts</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportButtons onCsv={handleCsv} onPdf={handlePdf} />
          {perms.canEdit("receipts") && (
            <Button type="button" onClick={() => setFormOpen(true)}>
              <Plus className="mr-2 size-4" />
              Generate receipt
            </Button>
          )}
        </div>
      </div>

      <Card className="shadow-none">
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs text-muted-foreground">
              ▸
            </span>
            <Input
              type="search"
              placeholder="Search number, particulars, reference…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-8 font-mono text-sm"
            />
          </div>
          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger className="w-44">
              <SelectValue placeholder="Type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              <SelectItem value="Income">Income</SelectItem>
              <SelectItem value="Expense">Expense</SelectItem>
              <SelectItem value="Monthly Dues">Monthly Dues</SelectItem>
              <SelectItem value="Class Submission">Class Submission</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as ReceiptSection)}
      >
        <TabsList className="w-full sm:w-auto">
          <TabsTrigger value="active" className="gap-1.5">
            <ReceiptText className="size-3.5" />
            Ledger
            <SectionCount value={sections.active.length} />
          </TabsTrigger>
          <TabsTrigger value="cancelled" className="gap-1.5">
            <History className="size-3.5" />
            Cancelled
            <SectionCount value={sections.cancelled.length} />
          </TabsTrigger>
          <TabsTrigger value="deleted" className="gap-1.5">
            <Trash2 className="size-3.5" />
            Deleted
            <SectionCount value={sections.deleted.length} />
          </TabsTrigger>
        </TabsList>

        <TabsContent value="active">
          <Card className="shadow-none">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold tracking-tight">
                Receipt ledger
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ReceiptTable
                receipts={sections.active}
                section="active"
                canEdit={perms.canEdit("receipts")}
                isAdmin={perms.isAdmin}
                busyId={busyId}
                onView={setViewing}
                onVerify={(r) => navigate(`/verify/${r.verificationCode}`)}
                onDelete={setDeleteTarget}
                onRestore={handleRestore}
                onPurge={setPurgeTarget}
                emptyTitle="No receipts"
                emptyDescription="Every income, expense and monthly dues record gets an official receipt automatically."
                emptyAction={
                  perms.canEdit("receipts") ? (
                    <Button type="button" onClick={() => setFormOpen(true)}>
                      Generate receipt
                    </Button>
                  ) : undefined
                }
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="cancelled">
          <Card className="shadow-none">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold tracking-tight">
                Cancelled receipts
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ReceiptTable
                receipts={sections.cancelled}
                section="cancelled"
                canEdit={perms.canEdit("receipts")}
                isAdmin={perms.isAdmin}
                busyId={busyId}
                onView={setViewing}
                onVerify={(r) => navigate(`/verify/${r.verificationCode}`)}
                onDelete={setDeleteTarget}
                onRestore={handleRestore}
                onPurge={setPurgeTarget}
                emptyTitle="No cancelled receipts"
                emptyDescription="Receipts you cancel stay on record here — they no longer verify as valid."
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="deleted">
          <Card className="shadow-none">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold tracking-tight">
                Deleted receipts
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ReceiptTable
                receipts={sections.deleted}
                section="deleted"
                canEdit={perms.canEdit("receipts")}
                isAdmin={perms.isAdmin}
                busyId={busyId}
                onView={setViewing}
                onVerify={(r) => navigate(`/verify/${r.verificationCode}`)}
                onDelete={setDeleteTarget}
                onRestore={handleRestore}
                onPurge={setPurgeTarget}
                emptyTitle="No deleted receipts"
                emptyDescription="Receipts deleted here, or automatically with a deleted transaction, stay recoverable until an administrator removes them for good."
              />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Card className="shadow-none">
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <div className="flex-1">
            <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Verify a receipt by code
            </Label>
            <div className="mt-1.5 flex gap-2">
              <Input
                value={verifyCode}
                onChange={(e) =>
                  setVerifyCode(e.target.value.toUpperCase())
                }
                placeholder="e.g. 3K9QZ7VX2M"
                className="max-w-xs font-mono"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && verifyCode.trim()) {
                    navigate(`/verify/${verifyCode.trim()}`);
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                disabled={!verifyCode.trim()}
                onClick={() => navigate(`/verify/${verifyCode.trim()}`)}
              >
                Verify
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <ReceiptView
        receipt={viewing}
        ministryName={settings.ministryName}
        onClose={() => setViewing(null)}
        onCancel={handleCancel}
        canCancel={perms.canEdit("receipts") && viewing?.deletedAt === null}
      />

      <GenerateReceiptDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        transactions={transactions}
        submissions={submissions}
        receipts={receipts}
        defaultIssuedBy={perms.identityName}
      />

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="font-mono">
              Delete {deleteTarget?.number}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              The receipt moves to Deleted receipts, stops verifying as valid
              and leaves the ledger. It can be restored by an administrator, and
              the deletion is recorded in the audit log.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyId !== null}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={busyId !== null}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {busyId !== null ? "Deleting…" : "Delete receipt"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={purgeTarget !== null}
        onOpenChange={(open) => !open && setPurgeTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="font-mono">
              Permanently delete {purgeTarget?.number}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This is the final confirmation. The receipt is erased from the
              shared ledger forever and can never be recovered. The action is
              recorded in the audit log.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyId !== null}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handlePurge}
              disabled={busyId !== null}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {busyId !== null ? "Deleting…" : "Delete forever"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function SectionCount({ value }: { value: number }) {
  return (
    <span className="rounded-full bg-foreground/10 px-1.5 font-mono text-[10px] tabular-nums text-foreground/70">
      {value}
    </span>
  );
}

interface ReceiptTableProps {
  receipts: Receipt[];
  section: ReceiptSection;
  canEdit: boolean;
  isAdmin: boolean;
  busyId: string | null;
  onView: (receipt: Receipt) => void;
  onVerify: (receipt: Receipt) => void;
  onDelete: (receipt: Receipt) => void;
  onRestore: (receipt: Receipt) => void;
  onPurge: (receipt: Receipt) => void;
  emptyTitle: string;
  emptyDescription: string;
  emptyAction?: ReactNode;
}

/** Shared table for a receipts section (ledger, cancelled or deleted). */
function ReceiptTable({
  receipts,
  section,
  canEdit,
  isAdmin,
  busyId,
  onView,
  onVerify,
  onDelete,
  onRestore,
  onPurge,
  emptyTitle,
  emptyDescription,
  emptyAction,
}: ReceiptTableProps) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Receipt no.
          </TableHead>
          <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Type
          </TableHead>
          <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Particulars
          </TableHead>
          <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Date
          </TableHead>
          <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Amount
          </TableHead>
          <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Status
          </TableHead>
          <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Actions
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {receipts.length === 0 ? (
          <TableRow>
            <TableCell colSpan={7} className="py-10 text-center">
              <Empty className="py-4">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ReceiptText className="size-5" />
                  </EmptyMedia>
                  <EmptyTitle className="font-mono text-sm uppercase tracking-wide">
                    {emptyTitle}
                  </EmptyTitle>
                  <EmptyDescription>{emptyDescription}</EmptyDescription>
                </EmptyHeader>
                {emptyAction && <EmptyContent>{emptyAction}</EmptyContent>}
              </Empty>
            </TableCell>
          </TableRow>
        ) : (
          receipts.map((r) => {
            const busy = busyId === r.id;
            return (
              <TableRow key={r.id}>
                <TableCell className="font-mono text-xs font-medium text-primary">
                  {r.number}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {r.type}
                </TableCell>
                <TableCell className="max-w-[240px]">
                  <div className="truncate">{r.particulars}</div>
                  {section === "deleted" && r.deletedAt !== null && (
                    <div className="font-mono text-[10px] text-muted-foreground">
                      deleted{" "}
                      {format(new Date(r.deletedAt), "dd MMM yyyy · HH:mm")}
                    </div>
                  )}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {format(new Date(r.date), "dd MMM yyyy")}
                </TableCell>
                <TableCell className="font-mono text-xs tabular-nums">
                  {fmtGHS(r.amount)}
                </TableCell>
                <TableCell>
                  <Badge
                    variant="outline"
                    className={cn(
                      "font-mono text-[10px] uppercase",
                      r.status === "Valid"
                        ? "border-income/30 bg-income/10 text-income"
                        : "border-expense/40 bg-expense/10 text-expense",
                    )}
                  >
                    {r.status}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 font-mono text-xs"
                      onClick={() => onView(r)}
                    >
                      view
                    </Button>
                    {section !== "deleted" && (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 font-mono text-xs"
                          onClick={() => onVerify(r)}
                        >
                          <QrCode className="mr-1 size-3" />
                          verify
                        </Button>
                        {canEdit && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 font-mono text-xs text-expense hover:text-expense"
                            onClick={() => onDelete(r)}
                            disabled={busy}
                          >
                            <Trash2 className="mr-1 size-3" />
                            delete
                          </Button>
                        )}
                      </>
                    )}
                    {section === "deleted" && isAdmin && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 font-mono text-xs"
                          onClick={() => onRestore(r)}
                          disabled={busy}
                        >
                          <RotateCcw className="mr-1 size-3" />
                          restore
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 font-mono text-xs text-expense"
                          onClick={() => onPurge(r)}
                          disabled={busy}
                        >
                          <Trash2 className="mr-1 size-3" />
                          purge
                        </Button>
                      </>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })
        )}
      </TableBody>
    </Table>
  );
}

function GenerateReceiptDialog({
  open,
  onOpenChange,
  transactions,
  submissions,
  receipts,
  defaultIssuedBy,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  transactions: Transaction[];
  submissions: Submission[];
  receipts: Receipt[];
  defaultIssuedBy: string;
}) {
  const perms = usePermissions();
  const [type, setType] = useState<ReceiptType>("Income");
  const [txId, setTxId] = useState("");
  const [subId, setSubId] = useState("");
  const [manual, setManual] = useState(false);
  const [particulars, setParticulars] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [receivedBy, setReceivedBy] = useState("");
  const [issuedBy, setIssuedBy] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setType("Income");
    setTxId("");
    setSubId("");
    setManual(false);
    setParticulars("");
    setAmount("");
    setReference("");
    setReceivedBy(defaultIssuedBy);
    setIssuedBy(defaultIssuedBy);
  }, [open, defaultIssuedBy]);

  // Sources that already have a live official receipt are excluded so a
  // record can never receive a second one.
  const receiptedTxIds = useMemo(() => {
    const ids = new Set<string>();
    for (const r of receipts) {
      if (r.deletedAt === null && r.transactionId) ids.add(r.transactionId);
    }
    return ids;
  }, [receipts]);
  const receiptedSubIds = useMemo(() => {
    const ids = new Set<string>();
    for (const r of receipts) {
      if (r.deletedAt === null && r.submissionId) ids.add(r.submissionId);
    }
    return ids;
  }, [receipts]);

  const incomeTx = transactions.filter(
    (t) => t.type === "income" && !receiptedTxIds.has(t.id),
  );
  const expenseTx = transactions.filter(
    (t) => t.type === "expense" && !receiptedTxIds.has(t.id),
  );
  const acceptedSubs = submissions.filter(
    (s) =>
      s.deletedAt === null &&
      s.status === "Accepted" &&
      !receiptedSubIds.has(s.id),
  );

  const sourceTx =
    type === "Income"
      ? incomeTx.find((t) => t.id === txId)
      : expenseTx.find((t) => t.id === txId);
  const sourceSub = acceptedSubs.find((s) => s.id === subId);

  const computedParticulars = manual
    ? particulars
    : sourceSub
      ? `Monthly class collection — ${sourceSub.className} Class, ${periodLabel(sourceSub.period)}`
      : sourceTx
        ? `${sourceTx.category} — ${sourceTx.counterparty}`
        : "";
  const computedAmount = manual
    ? Math.round(parseFloat(amount || "0") * 100)
    : sourceSub
      ? sourceSub.submittedAmount
      : sourceTx
        ? sourceTx.amount
        : 0;
  const computedReference = manual
    ? reference
    : sourceTx?.reference ?? sourceSub?.id.slice(0, 8).toUpperCase() ?? "";

  const handleCreate = async () => {
    if (!computedParticulars.trim() || computedAmount <= 0) {
      toast.error(
        manual
          ? "Fill in particulars and a valid amount"
          : "Choose a transaction or submission first",
      );
      return;
    }
    setBusy(true);
    try {
      const actor = {
        name: perms.identityName,
        email: perms.identityEmail,
        memberId: perms.linkedMember?.id ?? null,
      };
      await createReceipt(
        {
          type,
          particulars: computedParticulars.trim(),
          amount: computedAmount,
          date: new Date().toISOString().slice(0, 10),
          receivedBy: receivedBy.trim() || perms.identityName,
          reference: computedReference,
          issuedBy: issuedBy.trim() || perms.identityName,
          className: sourceSub?.className,
          transactionId: sourceTx?.id ?? null,
          submissionId: sourceSub?.id ?? null,
        },
        actor,
      );
      toast.success("Receipt generated", {
        description:
          "It now has a unique number, verification code and QR code.",
      });
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not generate");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-mono">Generate receipt</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Type
              </Label>
              <Select
                value={type}
                onValueChange={(v) => {
                  setType(v as ReceiptType);
                  setTxId("");
                  setSubId("");
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Income">Income</SelectItem>
                  <SelectItem value="Expense">Expense</SelectItem>
                  <SelectItem value="Class Submission">
                    Class Submission
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={manual}
                  onChange={(e) => setManual(e.target.checked)}
                  className="size-4 accent-[var(--primary)]"
                />
                Manual entry
              </label>
            </div>
          </div>

          {manual ? (
            <>
              <div className="space-y-1.5">
                <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Particulars
                </Label>
                <Input
                  value={particulars}
                  onChange={(e) => setParticulars(e.target.value)}
                  placeholder="What this receipt is for"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Amount (GHS)
                  </Label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Reference
                  </Label>
                  <Input
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="e.g. INC-0012"
                    className="font-mono"
                  />
                </div>
              </div>
            </>
          ) : type === "Class Submission" ? (
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Accepted submission
              </Label>
              <Select value={subId} onValueChange={setSubId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select submission" />
                </SelectTrigger>
                <SelectContent>
                  {acceptedSubs.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.className} · {periodLabel(s.period)} ·{" "}
                      {fmtGHS(s.submittedAmount)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                {type === "Income" ? "Income record" : "Expense record"}
              </Label>
              <Select value={txId} onValueChange={setTxId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select record" />
                </SelectTrigger>
                <SelectContent>
                  {(type === "Income" ? incomeTx : expenseTx).map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.reference} · {t.category} · {fmtGHS(t.amount)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="rounded-md border bg-muted/40 p-3 font-mono text-xs">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
              Receipt summary
            </p>
            <p className="mt-1 leading-5 text-foreground">
              {computedParticulars || "—"}
            </p>
            <p className="mt-1 tabular-nums">
              Amount: {fmtGHS(computedAmount)} · Ref:{" "}
              {computedReference || "—"}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Received by
              </Label>
              <Input
                value={receivedBy}
                onChange={(e) => setReceivedBy(e.target.value)}
                placeholder="e.g. E. Mensah"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Issued by
              </Label>
              <Input
                value={issuedBy}
                onChange={(e) => setIssuedBy(e.target.value)}
                placeholder="e.g. E. Mensah"
              />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button type="button" onClick={handleCreate} disabled={busy}>
            {busy && <Loader2 className="mr-2 size-4 animate-spin" />}
            Generate receipt
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
