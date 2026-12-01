import { FileClock, Send } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { api } from "@/convex/_generated/api";
import { ExportButtons } from "@/components/export-buttons";
import { NoAccess } from "@/components/no-access";
import { PageLoading } from "@/components/page-loading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { useCollection } from "@/hooks/use-collection";
import { usePermissions } from "@/hooks/use-permissions";
import { byNewestAuditFirst, formatAuditTime } from "@/lib/audit-format";
import { convex } from "@/lib/convex-client";
import { type AuditEntry } from "@/lib/db";
import { exportCsv, exportPdf } from "@/lib/export";

const MODULES = [
  "members",
  "dues",
  "submissions",
  "dues-settings",
  "treasury",
  "budget",
  "receipts",
  "recycle-bin",
  "user-management",
  "notifications",
  "error-log",
];

/** Friendly labels for modules whose stored key is not readable as-is. */
const MODULE_LABELS: Record<string, string> = {
  "error-log": "Error log",
};

/** How many devices a delivery entry could not reach. */
function failedDevices(entry: AuditEntry): number {
  return entry.delivery?.failures?.length ?? 0;
}

export default function AuditLogPage() {
  const { records: audit, loaded } = useCollection<AuditEntry>("audit");
  const perms = usePermissions();
  const [moduleFilter, setModuleFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(50);
  const [resending, setResending] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return audit
      .filter(
        (e) =>
          (moduleFilter === "all" || e.module === moduleFilter) &&
          (!q ||
            `${e.actorName} ${e.action} ${e.module} ${e.recordId ?? ""} ${e.reason ?? ""}`
              .toLowerCase()
              .includes(q)),
      )
      .sort(byNewestAuditFirst);
  }, [audit, moduleFilter, query]);

  const exportDate = new Date().toISOString().slice(0, 10);
  const exportColumns = [
    "Date / time",
    "User",
    "Action",
    "Module",
    "Record",
    "Reason",
  ];
  const exportRows = (list: AuditEntry[]) =>
    list.map((e) => [
      formatAuditTime(e.timestamp, "yyyy-MM-dd HH:mm:ss"),
      e.actorName || "Unknown",
      e.action || "—",
      e.module || "—",
      typeof e.recordId === "string" ? e.recordId : "",
      typeof e.reason === "string" ? e.reason : "",
    ]);

  const handleCsv = () => {
    exportCsv(
      `steward-audit-log-${exportDate}.csv`,
      exportColumns,
      exportRows(filtered),
    );
    toast.success("Audit log exported as CSV");
  };

  const handlePdf = () => {
    exportPdf({
      filename: `steward-audit-log-${exportDate}.pdf`,
      title: "Audit log",
      subtitle: `${filtered.length} events${moduleFilter === "all" ? "" : ` · ${moduleFilter}`}`,
      columns: exportColumns,
      rows: exportRows(filtered),
    });
    toast.success("Audit log exported as PDF");
  };

  // Retry the devices of one delivery that the push service refused. The
  // message itself is read from the stored entry server-side, never resent
  // from here.
  const handleResend = async (entry: AuditEntry) => {
    if (failedDevices(entry) === 0) return;
    setResending(entry.id);
    try {
      const result = await convex.mutation(api.push.resendFailedPushes, {
        auditId: entry.id,
      });
      toast.success(`Resending to ${result.queued} device(s)`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not resend the reminder",
      );
    } finally {
      setResending(null);
    }
  };

  // The audit feed is only subscribed for roles that may read it, so guard the
  // page before the loading state can wait on data that will never arrive.
  if (!perms.canView("audit-log")) {
    return <NoAccess page="The Audit Log" />;
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Audit Log</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportButtons onCsv={handleCsv} onPdf={handlePdf} />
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
              placeholder="Search actor, action, reason…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-8 font-mono text-sm"
            />
          </div>
          <Select value={moduleFilter} onValueChange={setModuleFilter}>
            <SelectTrigger className="w-full sm:w-44">
              <SelectValue placeholder="Module" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All modules</SelectItem>
              {MODULES.map((m) => (
                <SelectItem key={m} value={m}>
                  {MODULE_LABELS[m] ?? m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      <Card className="shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold tracking-tight">
            {filtered.length} events
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {!loaded ? (
            <PageLoading />
          ) : filtered.length === 0 ? (
            <Empty className="py-12">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FileClock className="size-5" />
                </EmptyMedia>
                <EmptyTitle className="font-mono text-sm uppercase tracking-wide">
                  No audit events
                </EmptyTitle>
                <EmptyDescription>
                  Actions like member changes, payment corrections and
                  submission reviews will appear here.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Date / time
                  </TableHead>
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    User
                  </TableHead>
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Action
                  </TableHead>
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Module
                  </TableHead>
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Record
                  </TableHead>
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Reason
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.slice(0, limit).map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                      {formatAuditTime(e.timestamp, "dd MMM yyyy · HH:mm:ss")}
                    </TableCell>
                    <TableCell className="font-medium">
                      {e.actorName || "Unknown"}
                    </TableCell>
                    <TableCell className="max-w-[260px] whitespace-normal break-words">
                      <span className="text-sm">{e.action || "—"}</span>
                      {typeof e.previous === "string" &&
                        typeof e.next === "string" && (
                          <p className="mt-0.5 break-words font-mono text-[10px] text-muted-foreground">
                            {e.previous} → {e.next}
                          </p>
                        )}
                      {failedDevices(e) > 0 && perms.canEdit("dues") && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="mt-2 h-7 gap-1 px-2 font-mono text-[10px]"
                          disabled={resending === e.id}
                          onClick={() => handleResend(e)}
                          title="Send the same notification again to the devices that failed"
                        >
                          <Send className="size-3" />
                          {resending === e.id
                            ? "Resending…"
                            : `Resend to ${failedDevices(e)} device(s)`}
                        </Button>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className="font-mono text-[10px] uppercase text-muted-foreground"
                      >
                        {e.module || "—"}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-[10px] text-muted-foreground">
                      {typeof e.recordId === "string"
                        ? e.recordId.slice(0, 8)
                        : "—"}
                    </TableCell>
                    <TableCell className="max-w-[320px] whitespace-pre-wrap break-words text-xs text-muted-foreground">
                      {typeof e.reason === "string" ? e.reason : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {filtered.length > limit && (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setLimit((l) => l + 50)}
          >
            Load more
          </Button>
        </div>
      )}
    </div>
  );
}
