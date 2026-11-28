import { Bug, Search } from "lucide-react";
import { useMemo, useState } from "react";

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
import { useCollection } from "@/hooks/use-collection";
import { usePermissions } from "@/hooks/use-permissions";
import { byNewestAuditFirst, formatAuditTime } from "@/lib/audit-format";
import { type AuditEntry } from "@/lib/db";

/** `reason` is written as "Context — Detail" followed by an optional stack. */
function splitReason(reason: unknown) {
  const text = typeof reason === "string" ? reason : "";
  const [head = "", ...rest] = text.split("\n");
  const dash = head.indexOf(" — ");
  return {
    context: dash >= 0 ? head.slice(0, dash) : head,
    detail: dash >= 0 ? head.slice(dash + 3) : "",
    stack: rest.join("\n").trim(),
  };
}

/**
 * Error Log — the reasons behind the verses.
 *
 * Users only ever see one of the rotating messages; the failure itself is
 * written here (through convex/errors.ts) so an Administrator or Auditor can
 * work out what actually happened. Read-only: entries come from the shared
 * audit trail and cannot be edited or removed from this page.
 */
export default function ErrorLogPage() {
  const { records: audit, loaded } = useCollection<AuditEntry>("audit");
  const perms = usePermissions();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(50);

  const errors = useMemo(() => {
    const q = query.trim().toLowerCase();
    return audit
      .filter((entry) => entry?.module === "error-log")
      .filter(
        (entry) =>
          !q ||
          `${entry.actorName ?? ""} ${entry.actorEmail ?? ""} ${
            typeof entry.reason === "string" ? entry.reason : ""
          }`
            .toLowerCase()
            .includes(q),
      )
      .sort(byNewestAuditFirst);
  }, [audit, query]);

  const visible = errors.slice(0, limit);

  // The audit feed is only subscribed for roles that may read it. Without this
  // guard an unauthorised direct visit waits on data that will never arrive.
  if (!perms.canView("audit-log")) {
    return <NoAccess page="The Error Log" />;
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="eyebrow-brass">Diagnostics</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Error Log</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
          The detail behind every failure users saw as a short verse. Only
          Administrators and Auditors can read this page.
        </p>
      </div>

      <Card className="shadow-none">
        <CardContent className="p-4">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Search user, context or detail…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="pl-8 font-mono text-sm"
            />
          </div>
        </CardContent>
      </Card>

      <Card className="shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold tracking-tight">
            {errors.length} error{errors.length === 1 ? "" : "s"}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {!loaded ? (
            <PageLoading />
          ) : errors.length === 0 ? (
            <Empty className="py-12">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Bug className="size-5" />
                </EmptyMedia>
                <EmptyTitle className="font-mono text-sm uppercase tracking-wide">
                  No errors recorded
                </EmptyTitle>
                <EmptyDescription>
                  Failures reported by the app will appear here with their
                  underlying reason.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ul className="divide-y divide-border/70">
              {visible.map((entry) => {
                const reason = splitReason(entry.reason);
                return (
                  <li key={entry.id} className="flex flex-col gap-2 p-4">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <Badge
                        variant="outline"
                        className="font-mono text-[10px] uppercase"
                      >
                        {reason.context || "Client"}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {entry.actorName || "Unknown"}
                        {entry.actorEmail ? ` · ${entry.actorEmail}` : ""}
                      </span>
                      <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                        {formatAuditTime(entry.timestamp, "dd MMM yyyy · HH:mm:ss")}
                      </span>
                    </div>
                    <p className="text-sm leading-6 break-words whitespace-pre-wrap">
                      {reason.detail || "No further detail was reported."}
                    </p>
                    {reason.stack && (
                      <details className="group">
                        <summary className="cursor-pointer text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground">
                          Technical detail
                        </summary>
                        <pre className="mt-2 max-h-56 overflow-auto rounded-md border border-border/70 bg-muted/30 p-3 font-mono text-[10px] leading-4 break-words whitespace-pre-wrap text-muted-foreground">
                          {reason.stack}
                        </pre>
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {errors.length > visible.length && (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setLimit((current) => current + 50)}
          >
            Show more
          </Button>
        </div>
      )}
    </div>
  );
}
