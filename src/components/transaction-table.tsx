import { useState } from "react";
import { format, parseISO } from "date-fns";
import { Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";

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
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { deleteTransaction, type Transaction } from "@/lib/db";
import { fmtGHS } from "@/lib/currency";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

interface TransactionTableProps {
  transactions: Transaction[];
  showType?: boolean;
  onEdit?: (transaction: Transaction) => void;
  onOpenDetail?: (transaction: Transaction) => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
}

export function TransactionTable({
  transactions,
  showType = false,
  onEdit,
  onOpenDetail,
  emptyTitle = "No records yet",
  emptyDescription = "Record your first income or expense entry. Everything is saved to the shared ledger.",
  emptyAction,
}: TransactionTableProps) {
  const [target, setTarget] = useState<Transaction | null>(null);
  const [deleting, setDeleting] = useState(false);

  const confirmDelete = async () => {
    if (!target) return;
    setDeleting(true);
    try {
      await deleteTransaction(target.id);
      toast.success("Record deleted", {
        description: `${target.reference} was moved to the recycle bin.`,
      });
    } catch (error) {
      toast.error("Could not delete record", {
        description:
          error instanceof Error ? error.message : "Unknown error",
      });
    } finally {
      setDeleting(false);
      setTarget(null);
    }
  };

  if (transactions.length === 0) {
    return (
      <Empty className="border bg-card py-12">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <span className="font-mono text-lg text-muted-foreground">∅</span>
          </EmptyMedia>
          <EmptyTitle className="font-mono text-sm uppercase tracking-wide">
            {emptyTitle}
          </EmptyTitle>
          <EmptyDescription>{emptyDescription}</EmptyDescription>
        </EmptyHeader>
        {emptyAction && <EmptyContent>{emptyAction}</EmptyContent>}
      </Empty>
    );
  }

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-24 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Ref
            </TableHead>
            {showType && (
              <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Type
              </TableHead>
            )}
            <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Date
            </TableHead>
            <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Category
            </TableHead>
            <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Details
            </TableHead>
            <TableHead className="text-right font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Amount
            </TableHead>
            <TableHead className="w-20 text-right">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {transactions.map((t) => (
            <TableRow
              key={t.id}
              onClick={() => onOpenDetail?.(t)}
              className={cn(onOpenDetail && "cursor-pointer")}
            >
              <TableCell className="font-mono text-xs text-muted-foreground">
                {t.reference}
              </TableCell>
              {showType && (
                <TableCell>
                  <Badge
                    variant="outline"
                    className={cn(
                      "font-mono text-[10px] uppercase",
                      t.type === "income"
                        ? "border-income/30 bg-income/10 text-income"
                        : "border-expense/30 bg-expense/10 text-expense",
                    )}
                  >
                    {t.type === "income" ? "INC" : "EXP"}
                  </Badge>
                </TableCell>
              )}
              <TableCell className="font-mono text-xs text-muted-foreground">
                {format(parseISO(t.date), "dd MMM yyyy")}
              </TableCell>
              <TableCell className="font-medium">{t.category}</TableCell>
              <TableCell className="max-w-56">
                <div className="truncate text-sm">{t.counterparty}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {t.recordedBy}
                  {t.notes ? ` · ${t.notes}` : ""}
                </div>
              </TableCell>
              <TableCell
                className={cn(
                  "text-right font-mono text-sm font-medium tabular-nums",
                  t.type === "income" ? "text-income" : "text-expense",
                )}
              >
                {t.type === "income" ? "+" : "−"}
                {fmtGHS(t.amount)}
              </TableCell>
              <TableCell>
                <div className="flex items-center justify-end gap-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7 text-muted-foreground"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEdit?.(t);
                    }}
                    aria-label={`Edit ${t.reference}`}
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7 text-muted-foreground hover:text-expense"
                    onClick={(e) => {
                      e.stopPropagation();
                      setTarget(t);
                    }}
                    aria-label={`Delete ${t.reference}`}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <AlertDialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open) setTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="font-mono">
              Delete {target?.reference}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {target?.type === "income" ? "Income" : "Expense"} of{" "}
              {target ? fmtGHS(target.amount) : ""} from{" "}
              {target ? format(parseISO(target.date), "dd MMM yyyy") : ""} will
              be moved to the recycle bin. It can be reviewed later but will no
              longer appear in balances or reports.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              disabled={deleting}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {deleting ? "Deleting…" : "Delete record"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
