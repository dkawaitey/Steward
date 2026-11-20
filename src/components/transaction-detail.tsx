import { format } from "date-fns";
import { Loader2, Paperclip, Send, Trash2 } from "lucide-react";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { toast } from "sonner";
import { useQuery } from "convex/react";

import { api } from "@/convex/_generated/api";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { fmtGHS } from "@/lib/currency";
import {
  addComment,
  attachReceipt,
  removeReceipt,
  type Transaction,
} from "@/lib/db";
import { cn } from "@/lib/utils";

interface TransactionDetailProps {
  transaction: Transaction | null;
  onClose: () => void;
  onEdit: (transaction: Transaction) => void;
  currentUser: string;
}

function fmtDateTime(ts: number): string {
  return format(new Date(ts), "dd MMM yyyy · HH:mm");
}

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

export function TransactionDetail({
  transaction,
  onClose,
  onEdit,
  currentUser,
}: TransactionDetailProps) {
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const receiptUrl = useQuery(
    api.data.getFileUrl,
    transaction?.receipt?.storageId
      ? { storageId: transaction.receipt.storageId }
      : "skip",
  );

  if (!transaction) return null;

  const isIncome = transaction.type === "income";

  const submitComment = async (event: FormEvent) => {
    event.preventDefault();
    const text = comment.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      await addComment(transaction.id, text, currentUser);
      setComment("");
      toast.success("Comment added", {
        description: "The team note was saved with this record.",
      });
    } catch (error) {
      toast.error("Could not add comment", {
        description:
          error instanceof Error ? error.message : "Unknown error",
      });
    } finally {
      setSending(false);
    }
  };

  const handleReceipt = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      await attachReceipt(transaction.id, file);
      toast.success("Receipt attached", {
        description: `${file.name} is saved with this record.`,
      });
    } catch (error) {
      toast.error("Could not attach receipt", {
        description:
          error instanceof Error ? error.message : "Unknown error",
      });
    } finally {
      setBusy(false);
      event.target.value = "";
    }
  };

  const handleRemoveReceipt = async () => {
    setBusy(true);
    try {
      await removeReceipt(transaction.id);
      toast.success("Receipt removed");
    } catch {
      toast.error("Could not remove receipt");
    } finally {
      setBusy(false);
    }
  };

  const fields: [string, string][] = [
    ["Date", format(new Date(`${transaction.date}T00:00:00`), "dd MMM yyyy")],
    ["Category", transaction.category],
    [isIncome ? "Source / Donor" : "Vendor", transaction.counterparty],
    [isIncome ? "Received by" : "Paid by", transaction.recordedBy],
    ["Created", fmtDateTime(transaction.createdAt)],
    ["Last updated", fmtDateTime(transaction.updatedAt)],
  ];

  const comments = transaction.comments ?? [];

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader className="pr-8">
          <div className="flex items-center gap-2">
            <Badge
              variant="outline"
              className={cn(
                "font-mono text-[10px] uppercase",
                isIncome
                  ? "border-income/30 bg-income/10 text-income"
                  : "border-expense/30 bg-expense/10 text-expense",
              )}
            >
              {isIncome ? "Income" : "Expense"}
            </Badge>
            <span className="font-mono text-xs text-muted-foreground">
              {transaction.reference}
            </span>
          </div>
          <DialogTitle className="mt-2 text-lg font-semibold tracking-tight">
            {transaction.category}
          </DialogTitle>
          <DialogDescription>
            {isIncome
              ? "Income received by the ministry"
              : "Ministry spending"}{" "}
            · {fmtGHS(transaction.amount)}
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-md border bg-muted/40 p-4">
          <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
            Amount
          </p>
          <p
            className={cn(
              "mt-1 font-mono text-2xl font-semibold tabular-nums",
              isIncome ? "text-income" : "text-expense",
            )}
          >
            {isIncome ? "+" : "−"}
            {fmtGHS(transaction.amount)}
          </p>
        </div>

        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          {fields.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
                {label}
              </dt>
              <dd className="mt-0.5 break-words">{value}</dd>
            </div>
          ))}
        </dl>

        {transaction.notes && (
          <div>
            <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
              Notes
            </p>
            <p className="mt-1 text-sm leading-6 text-foreground/90">
              {transaction.notes}
            </p>
          </div>
        )}

        {/* Receipt attachment */}
        <div className="rounded-md border p-3">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
              Receipt attachment
            </p>
            {transaction.receipt && (
              <span className="font-mono text-[10px] text-muted-foreground">
                {transaction.receipt.name} · {fmtSize(transaction.receipt.size)}
              </span>
            )}
          </div>
          {receiptUrl && transaction.receipt ? (
            <div className="mt-2">
              <img
                src={receiptUrl ?? undefined}
                alt={transaction.receipt.name}
                className="max-h-44 w-full rounded-md border object-contain bg-white"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-2 h-7 text-muted-foreground hover:text-expense"
                onClick={handleRemoveReceipt}
                disabled={busy}
              >
                <Trash2 className="mr-1.5 size-3.5" />
                Remove receipt
              </Button>
            </div>
          ) : (
            <label
              className={cn(
                "mt-2 flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-md border border-dashed px-4 py-5 text-center transition-colors hover:border-primary/50 hover:bg-accent/40",
                busy && "pointer-events-none opacity-60",
              )}
            >
              <input
                type="file"
                accept="image/*,.pdf"
                className="sr-only"
                onChange={handleReceipt}
                disabled={busy}
              />
              {busy ? (
                <Loader2 className="size-4 animate-spin text-muted-foreground" />
              ) : (
                <Paperclip className="size-4 text-muted-foreground" />
              )}
              <span className="text-xs font-medium">
                {busy ? "Saving…" : "Attach a receipt"}
              </span>
              <span className="text-[10px] text-muted-foreground">
                Photo or PDF · saved with the record
              </span>
            </label>
          )}
        </div>

        {/* Team comments */}
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
            Comments{" "}
            <span className="text-muted-foreground/70">({comments.length})</span>
          </p>
          {comments.length > 0 ? (
            <ScrollArea className="mt-2 max-h-44">
              <ul className="space-y-3 pr-3">
                {[...comments]
                  .sort((a, b) => a.createdAt - b.createdAt)
                  .map((c) => (
                    <li key={c.id} className="rounded-md border bg-muted/30 p-2.5">
                      <p className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-xs font-medium">{c.author}</span>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {fmtDateTime(c.createdAt)}
                        </span>
                      </p>
                      <p className="mt-1 text-sm leading-5">{c.text}</p>
                    </li>
                  ))}
              </ul>
            </ScrollArea>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">
              No comments yet — add a note for the team.
            </p>
          )}
          <form onSubmit={submitComment} className="mt-2 flex items-center gap-2">
            <Input
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Add a comment for the team…"
              className="h-9 flex-1"
            />
            <Button
              type="submit"
              size="icon"
              className="size-9 shrink-0"
              disabled={!comment.trim() || sending}
              aria-label="Add comment"
            >
              {sending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Send className="size-4" />
              )}
            </Button>
          </form>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button type="button" onClick={() => onEdit(transaction)}>
            Edit record
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
