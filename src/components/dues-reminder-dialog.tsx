import { BellRing, Loader2, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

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
import { convex } from "@/lib/convex-client";
import { fmtGHS } from "@/lib/currency";
import type { Member } from "@/lib/db";
import { periodLabel } from "@/lib/dues";

interface OwingMember {
  member: Member;
  due: number;
  paid: number;
}

function getErrorMessage(error: unknown): string {
  if (error && typeof error === "object" && "data" in error) {
    // ConvexError stores the message in .data
    return String((error as { data: unknown }).data);
  }
  if (error instanceof Error) return error.message;
  return "Unknown error";
}

export function DuesReminderDialog({
  className,
  period,
  owing,
  ministryName,
  paymentInstructions,
  onClose,
}: {
  className: string;
  period: string;
  owing: OwingMember[];
  ministryName: string;
  paymentInstructions: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);

  const reminderFor = (m: OwingMember) =>
    `Dear ${m.member.name},\n\nThis is a friendly reminder that your ${ministryName} monthly dues for ${periodLabel(period)} are outstanding.\n\n  Expected dues: GHS ${(m.due / 100).toFixed(2)}\n  Amount paid:   GHS ${(m.paid / 100).toFixed(2)}\n  Outstanding:   GHS ${((m.due - m.paid) / 100).toFixed(2)}\n\n${paymentInstructions}\n\nThank you for your faithful giving.`;

  const copyAll = async () => {
    const text = owing
      .map((o) => reminderFor(o))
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
        title: `${ministryName} — Dues reminder`,
        body: `${periodLabel(period)} dues for ${className} Class are outstanding. ${paymentInstructions}`,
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
            "None of the owing members have notifications on, an email address, or a phone number on file.",
        });
      } else {
        toast.success(`Reminder queued for ${parts.join(", ")}`, {
          description:
            "Only members of this class with outstanding dues were contacted.",
        });
      }
    } catch (error) {
      toast.error("Could not send reminders", {
        description: getErrorMessage(error),
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={!!className} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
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
            const text = reminderFor(o);
            const href = o.member.email
              ? `mailto:${o.member.email}?subject=${encodeURIComponent(
                  `${ministryName} — Dues reminder for ${periodLabel(period)}`,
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
