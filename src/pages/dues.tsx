import { format } from "date-fns";
import { BellRing, BadgeDollarSign, Plus, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";

import { DuesPaymentForm } from "@/components/dues-payment-form";
import { DuesReminderDialog } from "@/components/dues-reminder-dialog";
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
import { canRecordDuesFor } from "@/lib/class-scope";
import { CLASSES } from "@/lib/constants";
import { fmtGHS } from "@/lib/currency";
import {
  deleteDuesPayment,
  type DuesPayment,
  type Member,
} from "@/lib/db";
import {
  classDuesSummaries,
  currentPeriod,
  memberDuesRows,
  periodLabel,
  shiftPeriod,
  type DuesStatus,
} from "@/lib/dues";
import { owingForReminder, reminderClassFor } from "@/lib/dues-reminders";
import { exportCsv, exportPdf } from "@/lib/export";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<DuesStatus, string> = {
  Paid: "border-income/30 bg-income/10 text-income",
  "Partially Paid": "border-warning/40 bg-warning/10 text-warning",
  Owing: "border-expense/40 bg-expense/10 text-expense",
  Waived: "border-border bg-muted text-muted-foreground",
  "Not Due": "border-border bg-muted text-muted-foreground",
};

function StatusBadge({
  status,
  label,
}: {
  status: DuesStatus;
  /** Word shown instead of the status, e.g. "Not billed" before a member's first period. */
  label?: string;
}) {
  return (
    <Badge
      variant="outline"
      className={cn("font-mono text-[10px] uppercase", STATUS_TONE[status])}
    >
      {label ?? status}
    </Badge>
  );
}

function PaymentHistory({
  member,
  payments,
  period,
  canManage,
  onClose,
  onEdit,
  onDelete,
}: {
  member: Member | null;
  payments: DuesPayment[];
  period: string;
  /** False for a Member reading their own history — corrections stay with staff. */
  canManage: boolean;
  onClose: () => void;
  onEdit: (payment: DuesPayment) => void;
  onDelete: (payment: DuesPayment) => void;
}) {
  return (
    <Dialog open={!!member} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-mono">
            {member?.name} · {periodLabel(period)}
          </DialogTitle>
        </DialogHeader>
        {payments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No payments recorded.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {payments.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-md border bg-card px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="font-mono text-sm tabular-nums">
                    {fmtGHS(p.amountPaid)}
                    {p.waived && (
                      <span className="ml-2 text-[10px] uppercase text-muted-foreground">
                        waived
                      </span>
                    )}
                  </p>
                  <p className="truncate font-mono text-[10px] text-muted-foreground">
                    {p.method} · {format(new Date(p.paidAt), "dd MMM yyyy")} ·{" "}
                    {p.recordedBy}
                  </p>
                </div>
                {canManage && (
                  <div className="flex gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 font-mono text-xs"
                      onClick={() => onEdit(p)}
                    >
                      edit
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 font-mono text-xs text-expense"
                      onClick={() => onDelete(p)}
                    >
                      delete
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function DuesPage() {
  const settings = useSettings();
  const members = useMembers();
  const { records: allPayments, loaded: paymentsLoaded } =
    useCollection<DuesPayment>("dues");
  const perms = usePermissions();
  const isOrgRole = perms.role === "admin" || perms.role === "finance-head" || perms.role === "treasurer" || perms.role === "auditor";
  const [params] = useSearchParams();

  const [tab, setTab] = useState("classes");
  const [period, setPeriod] = useState(
    params.get("period") ?? currentPeriod(),
  );
  const [statusFilter, setStatusFilter] = useState(
    params.get("status") ?? "all",
  );
  const [classFilter, setClassFilter] = useState(params.get("class") ?? (perms.classScope || "all"));
  const [query, setQuery] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [payMember, setPayMember] = useState<Member | null>(null);
  const [payPayment, setPayPayment] = useState<DuesPayment | null>(null);
  const [historyMember, setHistoryMember] = useState<Member | null>(null);
  const [remindOpen, setRemindOpen] = useState(false);

  const scopedMembers = useMemo(
    () => members.filter((m) => perms.inScope(m.className)),
    [members, perms],
  );
  const scopedPayments = useMemo(
    () =>
      allPayments.filter(
        (p) =>
          scopedMembers.some((m) => m.id === p.memberId) && p.deletedAt === null,
      ),
    [allPayments, scopedMembers],
  );

  const rows = useMemo(
    () => memberDuesRows(scopedMembers, scopedPayments, period, settings),
    [scopedMembers, scopedPayments, period, settings],
  );
  const classRows = useMemo(
    () =>
      classDuesSummaries(scopedMembers, scopedPayments, period, settings).filter(
        (c) => classFilter === "all" || c.className === classFilter,
      ),
    [scopedMembers, scopedPayments, period, settings, classFilter],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (classFilter !== "all" && r.member.className !== classFilter)
        return false;
      if (q) {
        const haystack = `${r.member.name} ${r.member.memberId} ${r.member.className}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [rows, statusFilter, classFilter, query]);

  const stats = useMemo(() => {
    const expected = classRows.reduce((s, c) => s + c.expected, 0);
    const collected = classRows.reduce((s, c) => s + c.collected, 0);
    return { expected, collected, outstanding: expected - collected };
  }, [classRows]);

  // A plain Member records their own dues; staff record anyone in scope. The
  // server enforces exactly the same rule.
  const selfMember = perms.role === "ordinary" ? perms.linkedMember : null;
  const canRecord = (member: Member) =>
    canRecordDuesFor(perms, member, selfMember?.id ?? null);

  const openPay = (member: Member, payment: DuesPayment | null) => {
    setPayMember(member);
    setPayPayment(payment);
    setPayOpen(true);
  };

  const handleDeletePayment = async (payment: DuesPayment) => {
    await deleteDuesPayment(payment.id, {
      name: perms.identityName,
      email: perms.identityEmail,
      memberId: perms.linkedMember?.id ?? null,
    });
    toast.success("Payment moved to the recycle bin");
  };

  // The class reminders are for. A Class Leader is pinned to their own class;
  // an org-level role sees every class, so they must switch the page to one
  // class before anyone can be reminded. "All classes" never sends anything —
  // it previously listed owing members from every class under one class label.
  const reminderClass = reminderClassFor({
    isOrgRole,
    classFilter,
    classScope: perms.classScope,
  });

  // Members in the reminder class who owe for this period. `rows` may contain
  // every class for an Administrator, so the class is checked explicitly.
  const owingMembers = useMemo(
    () => owingForReminder(rows, reminderClass),
    [rows, reminderClass],
  );

  const classFilterOptions = useMemo(() => {
    const used = new Set(scopedMembers.map((m) => m.className).filter(Boolean));
    return CLASSES.filter((c) => used.has(c));
  }, [scopedMembers]);

  const exportColumns = [
    "Member",
    "Membership ID",
    "Class",
    "Due (GHS)",
    "Paid (GHS)",
    "Balance (GHS)",
    "Status",
  ];
  const exportRows = (list: typeof filtered) =>
    list.map((r) => [
      r.member.name,
      r.member.memberId,
      r.member.className || "",
      (r.due / 100).toFixed(2),
      (r.paid / 100).toFixed(2),
      (r.balance / 100).toFixed(2),
      r.status,
    ]);

  const handleCsv = () => {
    exportCsv(`steward-dues-${period}.csv`, exportColumns, exportRows(filtered));
    toast.success("Monthly dues exported as CSV");
  };

  const handlePdf = () => {
    exportPdf({
      filename: `steward-dues-${period}.pdf`,
      title: `Monthly dues · ${periodLabel(period)}`,
      subtitle: `${filtered.length} member records · ${classFilter === "all" ? "all classes" : `${classFilter} Class`}`,
      columns: exportColumns,
      rows: exportRows(filtered),
    });
    toast.success("Monthly dues exported as PDF");
  };

  if (!paymentsLoaded) return <PageLoading />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4">
        <div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">
            Monthly Dues
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Track each class's monthly collection: record payments, follow up
            the members who still owe, and export the month.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={period} onValueChange={setPeriod}>
            <SelectTrigger className="w-full font-mono text-xs sm:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[0, 1, 2, 3].map((n) => (
                <SelectItem key={n} value={shiftPeriod(currentPeriod(), -n)}>
                  {periodLabel(shiftPeriod(currentPeriod(), -n))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {isOrgRole && (
            <Select value={classFilter} onValueChange={setClassFilter}>
              <SelectTrigger className="w-full sm:w-40">
                <SelectValue placeholder="Choose a class" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All classes</SelectItem>
                {classFilterOptions.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <ExportButtons onCsv={handleCsv} onPdf={handlePdf} />
          {/* Recording and reminding share one line, so the heading keeps its
              own row above them for the page description. */}
          <div className="flex items-center gap-2 sm:ml-auto">
            {(perms.canEdit("dues") || selfMember) && (
              <Button
                type="button"
                onClick={() => {
                  setPayMember(selfMember);
                  setPayPayment(null);
                  setPayOpen(true);
                }}
              >
                <Plus className="mr-2 size-4" />
                {perms.canEdit("dues") ? "Record payment" : "Record my dues"}
              </Button>
            )}
            {perms.canEdit("dues") && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setRemindOpen(true)}
                disabled={!reminderClass || owingMembers.length === 0}
                title={
                  !reminderClass
                    ? "Switch to a class first — reminders only go to members of one class"
                    : owingMembers.length === 0
                      ? `No ${reminderClass} Class members owe this period`
                      : `Send dues reminder to ${reminderClass} Class members with unpaid dues`
                }
              >
                <BellRing className="mr-2 size-4" />
                Remind ({owingMembers.length})
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Expected"
          value={fmtGHS(stats.expected)}
          hint={`${classRows.reduce((s, c) => s + c.activeMembers, 0)} active members`}
        />
        <StatCard
          label="Collected"
          value={fmtGHS(stats.collected)}
          tone="income"
        />
        <StatCard
          label="Outstanding"
          value={fmtGHS(stats.outstanding)}
          tone={stats.outstanding > 0 ? "expense" : "income"}
        />
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="classes">By class</TabsTrigger>
          <TabsTrigger value="members">Individual members</TabsTrigger>
        </TabsList>

        <TabsContent value="classes" className="mt-4">
          <Card className="shadow-none">
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Class
                    </TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Active members
                    </TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Expected
                    </TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Collected
                    </TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Outstanding
                    </TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      %
                    </TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Status
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {classRows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="py-10 text-center">
                        <Empty className="py-4">
                          <EmptyHeader>
                            <EmptyMedia variant="icon">
                              <Users className="size-5" />
                            </EmptyMedia>
                            <EmptyTitle className="font-mono text-sm uppercase tracking-wide">
                              No classes with members
                            </EmptyTitle>
                            <EmptyDescription>
                              Add members to a class to see its dues summary.
                            </EmptyDescription>
                          </EmptyHeader>
                        </Empty>
                      </TableCell>
                    </TableRow>
                  ) : (
                    classRows.map((c) => {
                      const pct = c.percentage;
                      return (
                        <TableRow key={c.className}>
                          <TableCell className="font-medium">
                            {c.className}
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {c.activeMembers}
                          </TableCell>
                          <TableCell className="font-mono text-xs tabular-nums">
                            {fmtGHS(c.expected)}
                          </TableCell>
                          <TableCell className="font-mono text-xs tabular-nums text-income">
                            {fmtGHS(c.collected)}
                          </TableCell>
                          <TableCell
                            className={cn(
                              "font-mono text-xs tabular-nums",
                              c.outstanding > 0
                                ? "text-expense"
                                : "text-muted-foreground",
                            )}
                          >
                            {fmtGHS(c.outstanding)}
                          </TableCell>
                          <TableCell className="font-mono text-xs tabular-nums">
                            {pct}%
                          </TableCell>
                          <TableCell>
                            <StatusBadge
                              status={
                                c.percentage === 100
                                  ? "Paid"
                                  : c.percentage > 0
                                    ? "Partially Paid"
                                    : "Owing"
                              }
                            />
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="members" className="mt-4">
          <Card className="shadow-none">
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs text-muted-foreground">
                  ▸
                </span>
                <Input
                  type="search"
                  placeholder="Search member, ID, class…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="pl-8 font-mono text-sm"
                />
              </div>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-full sm:w-40">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  <SelectItem value="Paid">Paid</SelectItem>
                  <SelectItem value="Partially Paid">Partially paid</SelectItem>
                  <SelectItem value="Owing">Owing</SelectItem>
                  <SelectItem value="Waived">Waived</SelectItem>
                  <SelectItem value="Not Due">Not due</SelectItem>
                </SelectContent>
              </Select>
              {!isOrgRole && perms.classScope && (
                <div className="flex h-9 w-full items-center rounded-md border px-3 text-sm font-medium sm:w-40">
                  {perms.classScope} Class
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="mt-4 shadow-none">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold tracking-tight">
                Member records · {periodLabel(period)}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Member
                    </TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Class
                    </TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Due
                    </TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Paid
                    </TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Balance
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
                  {filtered.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="py-10 text-center">
                        <Empty className="py-4">
                          <EmptyHeader>
                            <EmptyMedia variant="icon">
                              <BadgeDollarSign className="size-5" />
                            </EmptyMedia>
                            <EmptyTitle className="font-mono text-sm uppercase tracking-wide">
                              No matching records
                            </EmptyTitle>
                            <EmptyDescription>
                              Try a different period, status or search.
                            </EmptyDescription>
                          </EmptyHeader>
                          <EmptyContent>
                            {perms.canEdit("dues") && (
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() => {
                                  setPayMember(null);
                                  setPayPayment(null);
                                  setPayOpen(true);
                                }}
                              >
                                Record a payment
                              </Button>
                            )}
                          </EmptyContent>
                        </Empty>
                      </TableCell>
                    </TableRow>
                  ) : (
                    filtered.map((r) => (
                      <TableRow key={r.member.id}>
                        <TableCell className="font-medium">
                          {r.member.name}
                          <span className="ml-1.5 font-mono text-[10px] text-muted-foreground">
                            {r.member.memberId}
                          </span>
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">
                          {r.member.className || "—"}
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums">
                          {fmtGHS(r.due)}
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums text-income">
                          {fmtGHS(r.paid)}
                        </TableCell>
                        <TableCell
                          className={cn(
                            "font-mono text-xs tabular-nums",
                            r.balance > 0 && r.status !== "Waived"
                              ? "text-expense"
                              : "text-muted-foreground",
                          )}
                        >
                          {fmtGHS(r.balance)}
                        </TableCell>
                        <TableCell>
                          <StatusBadge
                            status={r.status}
                            label={
                              r.member.duesStartPeriod &&
                              period < r.member.duesStartPeriod
                                ? "Not billed"
                                : r.status
                            }
                          />
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 font-mono text-xs"
                              onClick={() => setHistoryMember(r.member)}
                            >
                              history
                            </Button>
                            {canRecord(r.member) && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 font-mono text-xs"
                                onClick={() => openPay(r.member, null)}
                              >
                                record
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <DuesPaymentForm
        open={payOpen}
        onOpenChange={setPayOpen}
        members={scopedMembers}
        defaultMemberId={payMember?.id ?? selfMember?.id}
        period={period}
        settings={settings}
        payment={payPayment}
        selfOnly={!!selfMember && !perms.canEdit("dues")}
      />

      <DuesReminderDialog
        className={remindOpen && reminderClass ? reminderClass : ""}
        period={period}
        owing={owingMembers.map((r) => ({ member: r.member, due: r.due, paid: r.paid }))}
        ministryName={settings.ministryName}
        paymentInstructions={settings.paymentInstructions}
        onClose={() => setRemindOpen(false)}
      />

      <PaymentHistory
        member={historyMember}
        payments={
          historyMember
            ? scopedPayments.filter((p) => p.memberId === historyMember.id)
            : []
        }
        period={period}
        canManage={perms.canEdit("dues")}
        onClose={() => setHistoryMember(null)}
        onEdit={(p) => {
          if (historyMember) {
            setHistoryMember(null);
            openPay(historyMember, p);
          }
        }}
        onDelete={handleDeletePayment}
      />
    </div>
  );
}
