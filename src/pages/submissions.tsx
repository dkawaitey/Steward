import { format } from "date-fns";
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Eye,
  Loader2,
  Plus,
  Send,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { logFailure, toastFailure } from "@/lib/error-messages";

import { api } from "@/convex/_generated/api";
import { ExportButtons } from "@/components/export-buttons";
import { PageLoading } from "@/components/page-loading";
import { SubmissionForm } from "@/components/submission-form";
import { convex } from "@/lib/convex-client";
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
  DialogDescription,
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
import { Textarea } from "@/components/ui/textarea";
import { useCollection } from "@/hooks/use-collection";
import { useMembers } from "@/hooks/use-members";
import { usePermissions } from "@/hooks/use-permissions";
import { useSettings } from "@/hooks/use-settings";
import { useActiveTransactions } from "@/hooks/use-transactions";
import {
  canReviewSubmissions,
  canSubmitSubmission,
  classesInScope,
  visibleSubmissions,
} from "@/lib/class-scope";
import { CLASSES } from "@/lib/constants";
import { fmtGHS } from "@/lib/currency";
import { exportCsv, exportPdf } from "@/lib/export";
import {
  acceptSubmission,
  deleteSubmission,
  recordSubmissionIncome,
  rejectSubmission,
  submitSubmission,
  type DuesPayment,
  type Member,
  type Receipt,
  type Submission,
} from "@/lib/db";
import { submissionIncomeRecorded } from "@/lib/submission-income";
import {
  currentPeriod,
  memberDuesRows,
  periodLabel,
  periodShort,
  shiftPeriod,
} from "@/lib/dues";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<Submission["status"], string> = {
  Draft: "border-border bg-muted text-muted-foreground",
  Submitted: "border-warning/40 bg-warning/10 text-warning",
  Accepted: "border-income/30 bg-income/10 text-income",
  Rejected: "border-expense/40 bg-expense/10 text-expense",
};

function StatusBadge({ status }: { status: Submission["status"] }) {
  return (
    <Badge
      variant="outline"
      className={cn("font-mono text-[10px] uppercase", STATUS_TONE[status])}
    >
      {status}
    </Badge>
  );
}

function DetailsDialog({
  submission,
  onClose,
}: {
  submission: Submission | null;
  onClose: () => void;
}) {
  if (!submission) return null;
  const diff = submission.actualCollected - submission.submittedAmount;
  return (
    <Dialog open={!!submission} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-mono">
            {submission.className} · {periodLabel(submission.period)}
          </DialogTitle>
          <DialogDescription>
            Member → class → treasury traceability for this submission.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 font-mono text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-md border bg-muted/40 p-3">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Expected
              </p>
              <p className="mt-1 tabular-nums">{fmtGHS(submission.expected)}</p>
            </div>
            <div className="rounded-md border bg-muted/40 p-3">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Collected
              </p>
              <p className="mt-1 tabular-nums">
                {fmtGHS(submission.actualCollected)}
              </p>
            </div>
            <div className="rounded-md border bg-muted/40 p-3">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Submitted
              </p>
              <p className="mt-1 tabular-nums">
                {fmtGHS(submission.submittedAmount)}
              </p>
            </div>
            <div className="rounded-md border bg-muted/40 p-3">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Outstanding
              </p>
              <p className="mt-1 tabular-nums">
                {fmtGHS(submission.outstanding)}
              </p>
            </div>
          </div>
          {diff !== 0 && (
            <p className="flex items-center gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-warning">
              <AlertTriangle className="size-4 shrink-0" />
              Collected (GHS {(submission.actualCollected / 100).toFixed(2)}){" "}
              does not match submitted (GHS{" "}
              {(submission.submittedAmount / 100).toFixed(2)}).
            </p>
          )}
          <div className="space-y-1 text-muted-foreground">
            <p>
              Members: <span className="text-foreground">{submission.memberCount}</span> ·{" "}
              Submitted by: <span className="text-foreground">{submission.submittedBy}</span> ·{" "}
              {format(new Date(submission.submittedAt), "dd MMM yyyy")}
            </p>
            {submission.notes && (
              <p>
                Notes: <span className="text-foreground">{submission.notes}</span>
              </p>
            )}
            {submission.reviewedBy && (
              <p>
                Reviewed by:{" "}
                <span className="text-foreground">{submission.reviewedBy}</span> ·{" "}
                {submission.reviewedAt
                  ? format(new Date(submission.reviewedAt), "dd MMM yyyy HH:mm")
                  : ""}
              </p>
            )}
            {submission.rejectionReason && (
              <p className="text-expense">
                Rejection reason: {submission.rejectionReason}
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AcceptDialog({
  submission,
  mode = "accept",
  onClose,
  onConfirm,
}: {
  submission: Submission | null;
  /** "income" posts an already-accepted collection that never reached income. */
  mode?: "accept" | "income";
  onClose: () => void;
  onConfirm: (opts: { createIncome: boolean; generateReceipt: boolean }) => void;
}) {
  const [createIncome, setCreateIncome] = useState(true);
  const [generateReceipt, setGenerateReceipt] = useState(true);
  if (!submission) return null;
  const posting = mode === "income";
  return (
    <Dialog open={!!submission} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-mono">
            {posting ? "Record collection as income" : "Accept submission"}
          </DialogTitle>
          <DialogDescription>
            {posting && (
              <>
                Accepted before it reached the ledger — post it to income now.{" "}
              </>
            )}
            {submission.className} · {periodLabel(submission.period)} ·{" "}
            <span className="font-mono">{fmtGHS(submission.submittedAmount)}</span>
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {!posting && (
            <label className="flex items-center gap-2.5 rounded-md border bg-card px-3 py-2.5 text-sm">
              <input
                type="checkbox"
                checked={createIncome}
                onChange={(e) => setCreateIncome(e.target.checked)}
                className="size-4 accent-[var(--primary)]"
              />
              Record the collection as treasury income
            </label>
          )}
          <label className="flex items-center gap-2.5 rounded-md border bg-card px-3 py-2.5 text-sm">
            <input
              type="checkbox"
              checked={generateReceipt}
              onChange={(e) => setGenerateReceipt(e.target.checked)}
              className="size-4 accent-[var(--primary)]"
            />
            Issue an official receipt acknowledging receipt
          </label>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() =>
              onConfirm({
                createIncome: posting ? true : createIncome,
                generateReceipt,
              })
            }
          >
            <CheckCircle2 className="mr-2 size-4" />
            {posting ? "Record as income" : "Accept submission"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog({
  submission,
  onClose,
  onConfirm,
}: {
  submission: Submission | null;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  if (!submission) return null;
  return (
    <Dialog open={!!submission} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-mono">Reject submission</DialogTitle>
          <DialogDescription>
            {submission.className} · {periodLabel(submission.period)} — a reason
            is required before a submission can be rejected.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why is this submission being rejected?"
            rows={3}
          />
          <p className="text-xs text-muted-foreground">
            The reason is recorded in the audit log.
          </p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={!reason.trim()}
            onClick={() => onConfirm(reason)}
          >
            <XCircle className="mr-2 size-4" />
            Reject
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReminderDialog({
  className,
  period,
  owing,
  settings,
  onClose,
}: {
  className: string;
  period: string;
  owing: { member: Member; due: number; paid: number }[];
  settings: ReturnType<typeof useSettings>;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const reminderFor = (member: Member, due: number, paid: number) =>
    `Dear ${member.name},\n\nThis is a friendly reminder that your ${settings.ministryName} monthly dues for ${periodLabel(period)} are outstanding.\n\n  Expected dues: GHS ${(due / 100).toFixed(2)}\n  Amount paid:   GHS ${(paid / 100).toFixed(2)}\n  Outstanding:   GHS ${((due - paid) / 100).toFixed(2)}\n\n${settings.paymentInstructions}\n\nThank you for your faithful giving.`;

  const copyAll = async () => {
    const text = owing
      .map((o) => reminderFor(o.member, o.due, o.paid))
      .join("\n\n----\n\n");
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  /** One call fans out to every reachable channel: push, email and SMS. */
  const sendReminders = async () => {
    setSending(true);
    try {
      const result = await convex.mutation(api.push.triggerDuesReminder, {
        className,
        period,
        memberIds: owing.map((o) => o.member.id),
        title: `${settings.ministryName} — Dues reminder`,
        body: `${periodLabel(period)} dues for ${className} Class are outstanding. ${settings.paymentInstructions}`,
        url: "/dashboard/dues",
      });
      const parts = [
        result.queued > 0
          ? `${result.queued} device${result.queued === 1 ? "" : "s"}`
          : null,
        result.emails > 0
          ? `${result.emails} email${result.emails === 1 ? "" : "s"}`
          : null,
        result.sms > 0 ? `${result.sms} SMS` : null,
      ].filter((part): part is string => part !== null);
      if (parts.length === 0) {
        toast.info("Nothing could be sent", {
          description:
            "None of the owing members can be reached — no notifications switched on and no email address or phone number on file. Anyone who turned dues reminders off in Notifications is skipped by design.",
        });
      } else {
        toast.success(`Reminder queued for ${parts.join(", ")}`, {
          description:
            "Only members of this class with outstanding dues were contacted.",
        });
      }
    } catch (error) {
      toastFailure(error, "Sending dues reminders");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={!!className} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-mono">
            Send dues reminder · {className} Class
          </DialogTitle>
          <DialogDescription>
            {periodLabel(period)} — {owing.length} member
            {owing.length === 1 ? "" : "s"} with unpaid or outstanding dues.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {owing.map((o) => {
            const text = reminderFor(o.member, o.due, o.paid);
            const href = o.member.email
              ? `mailto:${o.member.email}?subject=${encodeURIComponent(
                  `${settings.ministryName} — Dues reminder for ${periodLabel(period)}`,
                )}&body=${encodeURIComponent(text)}`
              : null;
            return (
              <div
                key={o.member.id}
                className="rounded-md border bg-card p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">{o.member.name}</p>
                  <Badge
                    variant="outline"
                    className="font-mono text-[10px] uppercase text-expense"
                  >
                    owes {fmtGHS(o.due - o.paid)}
                  </Badge>
                </div>
                <p className="mt-1 whitespace-pre-wrap rounded-md bg-muted/50 p-2 font-mono text-[10px] leading-4 text-muted-foreground">
                  {text}
                </p>
                {href ? (
                  <a
                    href={href}
                    className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                  >
                    <Send className="size-3" />
                    Email reminder
                  </a>
                ) : (
                  <p className="mt-2 text-[10px] text-muted-foreground">
                    No email on file — copy below and send via WhatsApp.
                  </p>
                )}
              </div>
            );
          })}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button type="button" variant="outline" onClick={copyAll}>
            {copied ? "Copied ✓" : "Copy all reminders"}
          </Button>
          <Button type="button" onClick={sendReminders} disabled={sending}>
            {sending ? (
              <Loader2 className="mr-2 size-4 animate-spin" />
            ) : (
              <BellRing className="mr-2 size-4" />
            )}
            Send reminders
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function SubmissionsPage() {
  const settings = useSettings();
  const members = useMembers();
  const { records: payments, loaded: paymentsLoaded } =
    useCollection<DuesPayment>("dues");
  const { records: submissions, loaded: subsLoaded } =
    useCollection<Submission>("submissions");
  // Receipts and the ledger tell us whether an accepted collection is already
  // posted to income (see submissionIncomeRecorded).
  const { records: receipts } = useCollection<Receipt>("receipts");
  const transactions = useActiveTransactions();
  const perms = usePermissions();
  const isClassLeader = perms.effectiveIsClassLeader;
  const isOrgRole = perms.isOrgRole;
  const [params] = useSearchParams();

  const [classFilter, setClassFilter] = useState(params.get("class") ?? (perms.classScope || "all"));
  const [statusFilter, setStatusFilter] = useState(
    params.get("status") ?? "all",
  );
  const [period, setPeriod] = useState(params.get("period") ?? currentPeriod());
  const [formOpen, setFormOpen] = useState(false);
  const [details, setDetails] = useState<Submission | null>(null);
  const [accepting, setAccepting] = useState<Submission | null>(null);
  const [posting, setPosting] = useState<Submission | null>(null);
  const [rejecting, setRejecting] = useState<Submission | null>(null);
  const [reminding, setReminding] = useState<Submission | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const scoped = useMemo(
    () =>
      visibleSubmissions(submissions, perms, {
        classFilter,
        statusFilter,
        period,
      }),
    [submissions, perms, classFilter, statusFilter, period],
  );

  // Every class this role may see, not just the ones that happen to have a
  // submission — otherwise a filter for a class that has not submitted yet
  // simply doesn't exist, which reads as missing data.
  const classOptions = useMemo(
    () => classesInScope(perms, CLASSES),
    [perms],
  );

  const owingFor = (sub: Submission) => {
    const roster = members.filter(
      (m) => m.className === sub.className && m.deletedAt === null,
    );
    return memberDuesRows(roster, payments, sub.period, settings)
      .filter((r) => r.status === "Owing" || r.status === "Partially Paid")
      .map((r) => ({ member: r.member, due: r.due, paid: r.paid }));
  };

  const run = async (id: string, fn: () => Promise<void>, success: string) => {
    setBusyId(id);
    try {
      await fn();
      toast.success(success);
      return true;
    } catch (error) {
      toastFailure(error, "Reviewing a class submission");
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const canSubmit = (s: Submission) => canSubmitSubmission(perms, s);
  const canReview = () => canReviewSubmissions(perms);
  /** Accepted, but its collection never reached the income ledger. */
  const needsIncome = (s: Submission) =>
    s.status === "Accepted" &&
    !submissionIncomeRecorded(s, receipts, transactions);

  const exportDate = format(new Date(), "yyyy-MM-dd");
  const exportColumns = ["Class", "Period", "Expected", "Submitted", "Collected", "Status", "Submitted By", "Reviewed By"];
  const exportRows = (subs: Submission[]) =>
    subs.map((s) => [
      s.className,
      periodLabel(s.period),
      fmtGHS(s.expected),
      fmtGHS(s.submittedAmount),
      fmtGHS(s.actualCollected),
      s.status,
      s.submittedBy || "",
      s.reviewedBy || "",
    ]);

  const handleCsv = () => {
    exportCsv(`steward-submissions-${exportDate}.csv`, exportColumns, exportRows(scoped));
    toast.success("Submissions exported as CSV");
  };
  const handlePdf = () => {
    exportPdf({
      filename: `steward-submissions-${exportDate}.pdf`,
      title: "Class Submissions",
      subtitle: `${scoped.length} records · ${classFilter === "all" ? "all classes" : classFilter} · ${statusFilter === "all" ? "all statuses" : statusFilter}`,
      columns: exportColumns,
      rows: exportRows(scoped),
    });
    toast.success("Submissions exported as PDF");
  };

  if (!paymentsLoaded || !subsLoaded) return <PageLoading />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">
            Class Submissions
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportButtons onCsv={handleCsv} onPdf={handlePdf} />
          {perms.canEdit("submissions") && (
            <Button type="button" onClick={() => setFormOpen(true)}>
              <Plus className="mr-2 size-4" />
              New submission
            </Button>
          )}
        </div>
      </div>

      <Card className="shadow-none">
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <Select value={period} onValueChange={setPeriod}>
            <SelectTrigger className="w-full font-mono text-xs sm:w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All periods</SelectItem>
              {[0, 1, 2, 3].map((n) => (
                <SelectItem key={n} value={shiftPeriod(currentPeriod(), -n)}>
                  {periodLabel(shiftPeriod(currentPeriod(), -n))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {(isOrgRole || !isClassLeader) && (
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
          )}
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-full sm:w-44">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="Draft">Draft</SelectItem>
              <SelectItem value="Submitted">Submitted</SelectItem>
              <SelectItem value="Accepted">Accepted</SelectItem>
              <SelectItem value="Rejected">Rejected</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      <Card className="shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold tracking-tight">
            Submission ledger
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Class
                </TableHead>
                <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Period
                </TableHead>
                <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Expected
                </TableHead>
                <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Submitted
                </TableHead>
                <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Recon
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
              {scoped.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-10 text-center">
                    <Empty className="py-4">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <Send className="size-5" />
                        </EmptyMedia>
                        <EmptyTitle className="font-mono text-sm uppercase tracking-wide">
                          No submissions match
                        </EmptyTitle>
                        <EmptyDescription>
                          Class Leaders prepare monthly submissions here after
                          recording member payments.
                        </EmptyDescription>
                      </EmptyHeader>
                      <EmptyContent>
                        {perms.canEdit("submissions") && (
                          <Button
                            type="button"
                            onClick={() => setFormOpen(true)}
                          >
                            New submission
                          </Button>
                        )}
                      </EmptyContent>
                    </Empty>
                  </TableCell>
                </TableRow>
              ) : (
                scoped.map((s) => {
                  const diff = s.actualCollected - s.submittedAmount;
                  const busy = busyId === s.id;
                  return (
                    <TableRow key={s.id}>
                      <TableCell className="font-medium">{s.className}</TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        <span className="flex items-center gap-1.5">
                          {periodShort(s.period)}
                          {s.supplementOf && (
                            <Badge
                              variant="outline"
                              className="border-brass/40 bg-brass/10 px-1 font-mono text-[9px] tracking-wide text-brass uppercase"
                            >
                              Supplement
                            </Badge>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">
                        {fmtGHS(s.expected)}
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">
                        {fmtGHS(s.submittedAmount)}
                      </TableCell>
                      <TableCell>
                        {diff === 0 ? (
                          <span className="font-mono text-[10px] uppercase text-income">
                            ✓ match
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase text-warning">
                            <AlertTriangle className="size-3" />
                            {fmtGHS(Math.abs(diff))} diff
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={s.status} />
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 font-mono text-xs"
                            onClick={() => setDetails(s)}
                          >
                            <Eye className="mr-1 size-3" />
                            details
                          </Button>
                          {s.status === "Draft" && canSubmit(s) && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 px-2 font-mono text-xs"
                              disabled={busy}
                              onClick={() =>
                                run(s.id, async () => {
                                  await submitSubmission(s.id, {
                                    name: perms.identityName,
                                    fullName: perms.identityFullName,
                                    email: perms.identityEmail,
                                    memberId: perms.linkedMember?.id ?? null,
                                  });
                                  // Notify Treasurer / Finance Head / Admin
                                  // server-side — must await so delivery is
                                  // guaranteed even if the user navigates away.
                                  try {
                                    const pushResult = await convex.mutation(
                                      api.submissions.submissionSubmitted,
                                      {
                                        className: s.className,
                                        period: s.period,
                                        submittedAmount: s.submittedAmount,
                                        submittedBy: perms.identityName,
                                      },
                                    );
                                    if (pushResult.error) {
                                      logFailure(
                                        "Notifying reviewers about a submission",
                                        pushResult.error,
                                      );
                                      toast.warning(
                                        "Submission saved but notifications could not be sent",
                                        {
                                          description:
                                            "The reviewers will still see it in the app.",
                                        },
                                      );
                                    } else if (pushResult.queued === 0 && pushResult.emails === 0) {
                                      toast.info("No reviewers to notify", {
                                        description: pushResult.totalSubscriptions === 0
                                          ? "No Admin, Treasurer, or Finance Head has a device or email on file."
                                          : "No Admin, Treasurer, or Finance Head matched this class.",
                                      });
                                    }
                                  } catch {
                                    // Push delivery is best-effort
                                  }
                                }, "Submission sent for review")
                              }
                            >
                              {busy ? (
                                <Loader2 className="size-3 animate-spin" />
                              ) : (
                                <Send className="mr-1 size-3" />
                              )}
                              submit
                            </Button>
                          )}
                          {s.status === "Draft" && canSubmit(s) && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 font-mono text-xs text-expense"
                              disabled={busy}
                              onClick={() =>
                                run(s.id, () => deleteSubmission(s.id, {
                                  name: perms.identityName,
                                  fullName: perms.identityFullName,
                                  email: perms.identityEmail,
                                  memberId: perms.linkedMember?.id ?? null,
                                }), "Draft moved to the recycle bin")
                              }
                            >
                              delete
                            </Button>
                          )}
                          {s.status === "Submitted" && canReview() && (
                            <>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 border-income/40 px-2 font-mono text-xs text-income"
                                onClick={() => setAccepting(s)}
                              >
                                accept
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 border-expense/40 px-2 font-mono text-xs text-expense"
                                onClick={() => setRejecting(s)}
                              >
                                reject
                              </Button>
                            </>
                          )}
                          {needsIncome(s) && canReview() && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 border-income/40 px-2 font-mono text-xs text-income"
                              disabled={busy}
                              title="This collection is not in the income ledger yet"
                              onClick={() => setPosting(s)}
                            >
                              record income
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 font-mono text-xs"
                            onClick={() => setReminding(s)}
                            disabled={owingFor(s).length === 0}
                            title={
                              owingFor(s).length === 0
                                ? "No members owing"
                                : "Send dues reminder"
                            }
                          >
                            <BellRing className="mr-1 size-3" />
                            remind
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <SubmissionForm
        open={formOpen}
        onOpenChange={setFormOpen}
        members={members}
        payments={payments}
        settings={settings}
        fixedClass={perms.classScope ?? undefined}
        period={currentPeriod()}
      />

      <DetailsDialog submission={details} onClose={() => setDetails(null)} />

      <AcceptDialog
        submission={accepting}
        onClose={() => setAccepting(null)}
        onConfirm={(opts) => {
          if (!accepting) return;
          const snapshot = { ...accepting };
          run(
            accepting.id,
            () =>
              acceptSubmission(accepting.id, {
                name: perms.identityName,
                fullName: perms.identityFullName,
                email: perms.identityEmail,
                memberId: perms.linkedMember?.id ?? null,
              }, opts),
            "Submission accepted — collection recorded and receipt issued",
          ).then(async (ok) => {
            if (!ok) return;
            // Notify the Class Leader server-side
            try {
              const pushResult = await convex.mutation(
                api.submissions.submissionAccepted,
                {
                  className: snapshot.className,
                  period: snapshot.period,
                  submittedAmount: snapshot.submittedAmount,
                },
              );
              if (pushResult.error) {
                logFailure("Notifying the Class Leader", pushResult.error);
                toast.warning("Class Leader could not be notified", {
                  description: "They will still see the decision in the app.",
                });
              } else if (
                pushResult.queued === 0 &&
                pushResult.emails === 0 &&
                pushResult.totalSubscriptions > 0
              ) {
                if (pushResult.callerIsClassLeader) {
                  // Caller is the class leader — no one else to notify, that's fine
                } else if (pushResult.classLeaderCount === 0) {
                  toast.warning("No Class Leader assigned", {
                    description: `${snapshot.className} Class has no registered Class Leader.`,
                  });
                } else {
                  toast.info("Class Leader not notified", {
                    description: `No Class Leader of ${snapshot.className} Class is reachable — none is subscribed, or they turned class submissions off in Notifications.`,
                  });
                }
              }
            } catch {
              // Push delivery is best-effort
            }
            setAccepting(null);
          });
        }}
      />

      <AcceptDialog
        submission={posting}
        mode="income"
        onClose={() => setPosting(null)}
        onConfirm={(opts) => {
          if (!posting) return;
          run(
            posting.id,
            () =>
              recordSubmissionIncome(
                posting.id,
                {
                  name: perms.identityName,
                  fullName: perms.identityFullName,
                  email: perms.identityEmail,
                  memberId: perms.linkedMember?.id ?? null,
                },
                opts,
              ),
            "Collection recorded as income and receipt issued",
          ).then(() => setPosting(null));
        }}
      />

      <RejectDialog
        submission={rejecting}
        onClose={() => setRejecting(null)}
        onConfirm={(reason) => {
          if (!rejecting) return;
          const snapshot = { ...rejecting };
          run(
            rejecting.id,
            () =>
              rejectSubmission(rejecting.id, {
                name: perms.identityName,
                fullName: perms.identityFullName,
                email: perms.identityEmail,
                memberId: perms.linkedMember?.id ?? null,
              }, reason),
            "Submission rejected with reason",
          ).then(async (ok) => {
            if (!ok) return;
            // Notify the Class Leader server-side with the rejection reason
            try {
              const pushResult = await convex.mutation(
                api.submissions.submissionRejected,
                {
                  className: snapshot.className,
                  period: snapshot.period,
                  submittedAmount: snapshot.submittedAmount,
                  rejectionReason: reason,
                },
              );
              if (pushResult.error) {
                logFailure("Notifying the Class Leader", pushResult.error);
                toast.warning("Class Leader could not be notified", {
                  description: "They will still see the decision in the app.",
                });
              } else if (
                pushResult.queued === 0 &&
                pushResult.emails === 0 &&
                pushResult.totalSubscriptions > 0
              ) {
                if (pushResult.classLeaderCount === 0) {
                  toast.warning("No Class Leader assigned", {
                    description: `${snapshot.className} Class has no registered Class Leader.`,
                  });
                } else {
                  toast.info("Class Leader not notified", {
                    description: `No Class Leader of ${snapshot.className} Class is reachable — none is subscribed, or they turned class submissions off in Notifications.`,
                  });
                }
              }
            } catch {
              // Push delivery is best-effort
            }
            setRejecting(null);
          });
        }}
      />

      <ReminderDialog
        className={reminding?.className ?? ""}
        period={reminding?.period ?? currentPeriod()}
        owing={reminding ? owingFor(reminding) : []}
        settings={settings}
        onClose={() => setReminding(null)}
      />
    </div>
  );
}
