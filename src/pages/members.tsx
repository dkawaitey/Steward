import { ChevronDown, Link2, Pencil, Plus, Trash2, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { toastFailure } from "@/lib/error-messages";

import { AccountLinkDialog } from "@/components/account-link-dialog";
import { ExportButtons } from "@/components/export-buttons";
import { MemberForm } from "@/components/member-form";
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

import { useCollection } from "@/hooks/use-collection";
import { useMembers, useMembersLoaded } from "@/hooks/use-members";
import { usePermissions } from "@/hooks/use-permissions";
import { useSettings } from "@/hooks/use-settings";
import {
  AUTO_INACTIVE_MISSED_PERIODS,
  consecutiveMissedPeriods,
  lastClosedPeriod,
} from "@/convex/duesCore";
import { CLASSES } from "@/lib/constants";
import {
  deleteMember,
  setMemberStatus,
  type DuesPayment,
  type Member,
} from "@/lib/db";
import { duesAmountFor } from "@/lib/dues";
import { exportCsv, exportPdf } from "@/lib/export";
import { ROLE_LABELS, roleForPosition } from "@/lib/roles";
import { cn } from "@/lib/utils";

const ROLE_TONE: Record<string, string> = {
  admin: "border-primary/40 bg-primary/10 text-primary",
  "youth-president": "border-primary/40 bg-primary/10 text-primary",
  "finance-head": "border-warning/40 bg-warning/10 text-warning",
  treasurer: "border-income/30 bg-income/10 text-income",
  "class-leader": "border-border bg-muted text-muted-foreground",
  auditor: "border-border bg-muted text-muted-foreground",
  ordinary: "border-border bg-muted text-muted-foreground",
  none: "border-border bg-muted text-muted-foreground",
};

export default function MembersPage() {
  const loaded = useMembersLoaded();

  const members = useMembers();
  const { records: duesPayments } = useCollection<DuesPayment>("dues");
  const settings = useSettings();
  const perms = usePermissions();
  const isClassLeader = perms.effectiveIsClassLeader;
  const isOrgRole = perms.isOrgRole;
  const [params] = useSearchParams();

  const [query, setQuery] = useState("");
  const [classFilter, setClassFilter] = useState(params.get("class") ?? (perms.classScope || "all"));
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [deleting, setDeleting] = useState<Member | null>(null);
  const [linking, setLinking] = useState<Member | null>(null);

  const scopedMembers = useMemo(
    () =>
      // Org-level roles (admin, finance-head, treasurer, auditor) see all
      // members regardless of dual-role class-leader status.
      isOrgRole ? members : members.filter((m) => perms.inScope(m.className)),
    [members, isOrgRole, perms],
  );

  // The stat cards follow the class filter, so a class leader always sees the
  // numbers for the class they are looking at.
  const classScoped = useMemo(
    () =>
      classFilter === "all"
        ? scopedMembers
        : scopedMembers.filter((m) => m.className === classFilter),
    [scopedMembers, classFilter],
  );

  const stats = useMemo(() => {
    const active = classScoped.filter(
      (m) => m.membershipStatus === "active",
    ).length;
    const classes = new Set(
      classScoped.map((m) => m.className).filter(Boolean),
    );
    return {
      total: classScoped.length,
      active,
      inactive: classScoped.length - active,
      classes: classes.size,
    };
  }, [classScoped]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return classScoped
      .filter((m) => {
        if (q) {
          const haystack = [
            m.memberId,
            m.name,
            m.phone,
            m.location,
            m.className,
            m.leadershipPosition,
            m.email,
          ]
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [classScoped, query]);

  // Dues months each member has gone without a record, through the last
  // closed month. Three of them is the automatic dormancy threshold.
  const missedByMember = useMemo(() => {
    const map = new Map<string, string[]>();
    const endPeriod = lastClosedPeriod();
    // Nobody owes anything until a monthly amount is configured, so there is
    // no dormancy to report before then either.
    if (!(duesAmountFor(endPeriod, settings) > 0)) return map;
    for (const member of scopedMembers) {
      map.set(
        member.id,
        consecutiveMissedPeriods(member, duesPayments, endPeriod, {
          maxPeriods: AUTO_INACTIVE_MISSED_PERIODS,
        }),
      );
    }
    return map;
  }, [scopedMembers, duesPayments, settings]);

  const handleToggleStatus = async (member: Member) => {
    const next = member.membershipStatus === "active" ? "inactive" : "active";
    try {
      await setMemberStatus(member.id, next, {
        name: perms.identityName,
        email: perms.identityEmail,
        memberId: perms.linkedMember?.id ?? null,
      });
      toast.success(`${member.name} is now ${next}`, {
        description:
          next === "inactive"
            ? "Excluded from expected dues and reminders until re-activated."
            : "Included in expected dues and reminders again. A manual status wins over the automatic dormancy rule.",
      });
    } catch (error) {
      toastFailure(error, "Changing a member's status");
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await deleteMember(deleting.id, {
        name: perms.identityName,
        email: perms.identityEmail,
        memberId: perms.linkedMember?.id ?? null,
      });
      toast.success("Member moved to the recycle bin", {
        description:
          "Their dues and financial history are preserved.",
      });
      setDeleting(null);
    } catch (error) {
      toastFailure(error, "Moving a member to the recycle bin");
    }
  };

  const exportDate = new Date().toISOString().slice(0, 10);
  const exportRows = (list: Member[]) =>
    list.map((m) => [
      m.memberId,
      m.name,
      m.className || "",
      m.leadershipPosition || "",
      m.membershipStatus,
      m.phone,
      m.location,
      m.accountLinkedEmail ?? "",
    ]);

  const handleCsv = () => {
    exportCsv(
      `steward-members-${exportDate}.csv`,
      [
        "Membership ID",
        "Name",
        "Class",
        "Position",
        "Status",
        "Phone",
        "Area",
        "Linked account",
      ],
      exportRows(filtered),
    );
    toast.success("Members exported as CSV");
  };

  const handlePdf = () => {
    exportPdf({
      filename: `steward-members-${exportDate}.pdf`,
      title: "Member directory",
      subtitle: `${filtered.length} members${classFilter === "all" ? "" : ` · ${classFilter} Class`}`,
      columns: [
        "Membership ID",
        "Name",
        "Class",
        "Position",
        "Status",
        "Phone",
        "Area",
      ],
      rows: exportRows(filtered).map((row) => row.slice(0, 7)),
    });
    toast.success("Members exported as PDF");
  };

  if (!loaded) return <PageLoading />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Members</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportButtons onCsv={handleCsv} onPdf={handlePdf} />
          {perms.canAddMembers() && (
            <Button
              type="button"
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus className="mr-2 size-4" />
              Add member
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Total Members"
          value={String(stats.total)}
          icon={Users}
        />
        <StatCard
          label="Active"
          value={String(stats.active)}
          tone="income"
        />
        {isOrgRole && (
          <StatCard
            label="Classes"
            value={String(stats.classes)}
            hint="Millison · Reuben · Romina · Jacob"
          />
        )}
        <StatCard label="Inactive" value={String(stats.inactive)} />
      </div>

      {(isOrgRole || !isClassLeader) && (
        <Card className="shadow-none">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs text-muted-foreground">
                ▸
              </span>
              <Input
                type="search"
                placeholder="Search name, membership ID, phone, class…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="pl-8 font-mono text-sm"
              />
            </div>
            {isOrgRole ? (
              <Select value={classFilter} onValueChange={setClassFilter}>
                <SelectTrigger className="w-full sm:w-44">
                  <SelectValue placeholder="Class" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All classes</SelectItem>
                  {CLASSES.map((className) => (
                    <SelectItem key={className} value={className}>
                      {className}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="flex h-9 w-full items-center rounded-md border px-3 text-sm font-medium sm:w-44">
                {classFilter} Class
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card className="shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold tracking-tight">
            Member directory
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4">
          {members.length === 0 ? (
            <Empty className="py-12">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Users className="size-5" />
                </EmptyMedia>
                <EmptyTitle className="font-mono text-sm uppercase tracking-wide">
                  No members yet
                </EmptyTitle>
                <EmptyDescription>
                  Add members directly to start recording dues and collections
                  — every member belongs to exactly one class.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                {perms.canAddMembers() && (
                  <Button
                    type="button"
                    onClick={() => {
                      setEditing(null);
                      setFormOpen(true);
                    }}
                  >
                    <Plus className="mr-2 size-4" />
                    Add member
                  </Button>
                )}
              </EmptyContent>
            </Empty>
          ) : filtered.length === 0 ? (
            <Empty className="py-12">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <span className="font-mono text-lg text-muted-foreground">∅</span>
                </EmptyMedia>
                <EmptyTitle className="font-mono text-sm uppercase tracking-wide">
                  No matching members
                </EmptyTitle>
                <EmptyDescription>
                  Try clearing the search or choosing a different class.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <MemberDirectoryCards
              members={filtered}
              perms={perms}
              missedByMember={missedByMember}
              onEdit={(m) => { setEditing(m); setFormOpen(true); }}
              onDelete={setDeleting}
              onLink={setLinking}
              onToggleStatus={handleToggleStatus}
            />
          )}
        </CardContent>
      </Card>

      {linking && (
        <AccountLinkDialog
          member={linking}
          open
          onOpenChange={(open) => !open && setLinking(null)}
        />
      )}

      <MemberForm
        open={formOpen}
        onOpenChange={setFormOpen}
        member={editing}
        onSaved={() => setEditing(null)}
      />

      <AlertDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="font-mono">
              Confirm member deletion
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleting?.name} will be moved to the Recycle Bin.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Member Directory Cards                                              */
/* ------------------------------------------------------------------ */

function MemberDirectoryCards({
  members,
  perms,
  missedByMember,
  onEdit,
  onDelete,
  onLink,
  onToggleStatus,
}: {
  members: Member[];
  perms: ReturnType<typeof usePermissions>;
  /** Missed dues periods per member, for the dormancy warning. */
  missedByMember: Map<string, string[]>;
  onEdit: (m: Member) => void;
  onDelete: (m: Member) => void;
  onLink: (m: Member) => void;
  onToggleStatus: (m: Member) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-2 sm:grid sm:grid-cols-2 xl:grid-cols-3">
      {members.map((m) => {
        const role = roleForPosition(m.leadershipPosition);
        const isOpen = openId === m.id;
        const initials = m.name
          .split(" ")
          .map((w) => w[0])
          .slice(0, 2)
          .join("")
          .toUpperCase();
        const roleLabel =
          m.alsoClassLeader && m.leadershipPosition !== "Class Leader"
            ? `${ROLE_LABELS[role]} + CL`
            : ROLE_LABELS[role];

        return (
          <div
            key={m.id}
            className={cn(
              "overflow-hidden rounded-xl border bg-card/60 transition-all duration-200",
              isOpen
                ? "border-primary/30 shadow-sm"
                : "border-border/40 hover:border-border/70",
            )}
          >
            {/* Header — who they are, and whether they are active */}
            <button
              type="button"
              onClick={() => setOpenId(isOpen ? null : m.id)}
              aria-expanded={isOpen}
              className="flex w-full items-center gap-3 p-3 text-left"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 font-mono text-xs font-bold text-primary">
                {initials}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium leading-tight">
                  {m.name}
                </span>
                <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground">
                  {m.memberId}
                </span>
              </span>
              <span
                className={cn(
                  "shrink-0 rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase leading-tight",
                  m.membershipStatus === "active"
                    ? "border-income/30 bg-income/10 text-income"
                    : "border-border bg-muted text-muted-foreground",
                )}
              >
                {m.membershipStatus}
              </span>
              <ChevronDown
                className={cn(
                  "size-3.5 shrink-0 text-muted-foreground transition-transform duration-200",
                  isOpen ? "rotate-180" : "rotate-0",
                )}
              />
            </button>

            {/* Tags — one wrapping row, the same at every width */}
            <div className="flex flex-wrap items-center gap-1 px-3 pb-3">
              <Badge
                variant="outline"
                className="font-mono text-[9px] uppercase leading-none"
              >
                {m.className || "No class"}
              </Badge>
              <Badge
                variant="outline"
                className={cn(
                  "font-mono text-[9px] uppercase leading-none",
                  ROLE_TONE[role],
                )}
              >
                {roleLabel}
              </Badge>
              {m.membershipStatusManual && (
                <span className="font-mono text-[9px] uppercase text-muted-foreground">
                  manual
                </span>
              )}
              {m.membershipStatus === "active" &&
                (missedByMember.get(m.id)?.length ?? 0) >=
                  AUTO_INACTIVE_MISSED_PERIODS && (
                  <span className="rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 font-mono text-[9px] uppercase leading-none text-warning">
                    {AUTO_INACTIVE_MISSED_PERIODS} missed dues
                  </span>
                )}
            </div>

            {/* Expanded details */}
            {isOpen && (
              <div className="border-t border-border/30 px-3 pb-3 pt-3">
                <dl className="grid grid-cols-1 gap-x-4 gap-y-3 text-xs sm:grid-cols-2">
                  <DetailItem label="Position" className="sm:col-span-2">
                    {m.leadershipPosition || "—"}
                    {m.alsoClassLeader &&
                      m.leadershipPosition !== "Class Leader" &&
                      " + Class Leader"}
                  </DetailItem>
                  <DetailItem label="Gender">
                    {m.gender || "—"}
                  </DetailItem>
                  <DetailItem label="Phone">
                    {m.phone || "—"}
                  </DetailItem>
                  <DetailItem label="Area">
                    {m.location || "—"}
                  </DetailItem>
                  <DetailItem label="Joined">
                    {m.membershipDate || "—"}
                  </DetailItem>
                  <DetailItem label="Membership ID">
                    <span className="font-mono">{m.memberId || "—"}</span>
                  </DetailItem>
                  <DetailItem
                    label="Linked account"
                    className="sm:col-span-2"
                  >
                    {m.accountLinkedEmail ? (
                      <span className="text-income">
                        ● {m.accountLinkedEmail}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">
                        Not linked
                      </span>
                    )}
                  </DetailItem>
                </dl>

                {m.notes && (
                  <p className="mt-3 break-words whitespace-pre-wrap rounded-lg bg-muted/30 p-2 text-xs text-muted-foreground">
                    {m.notes}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border/30 pt-2.5">
                  {perms.isAdmin && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 font-mono text-[10px]"
                      onClick={() => onLink(m)}
                    >
                      <Link2 className="mr-1 size-3" />
                      {m.accountLinkedEmail ? "manage" : "link"}
                    </Button>
                  )}
                  {perms.canEdit("members") && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 font-mono text-[10px]"
                      onClick={() => onToggleStatus(m)}
                    >
                      {m.membershipStatus === "active" ? "deactivate" : "activate"}
                    </Button>
                  )}
                  {perms.canEdit("members") && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 font-mono text-[10px]"
                      onClick={() => onEdit(m)}
                    >
                      <Pencil className="mr-1 size-3" />
                      edit
                    </Button>
                  )}
                  {perms.canEdit("members") && (
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 font-mono text-[10px] text-expense"
                          disabled={!perms.isAdmin}
                        >
                          <Trash2 className="mr-1 size-3" />
                          delete
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle className="font-mono">
                            Delete {m.name}?
                          </AlertDialogTitle>
                          <AlertDialogDescription>
                            The member moves to the Recycle Bin — their dues
                            and financial history are preserved.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => onDelete(m)}
                            className="bg-destructive text-white hover:bg-destructive/90"
                          >
                            Delete member
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function DetailItem({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
        {label}
      </dt>
      <dd className="mt-0.5 break-words font-medium leading-snug">
        {children}
      </dd>
    </div>
  );
}
