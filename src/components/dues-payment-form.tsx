import { Checkbox } from "@/components/ui/checkbox";
import { Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/lib/error-messages";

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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/hooks/use-permissions";
import {
  createDuesPayment,
  draftLatePaymentSupplement,
  updateDuesPayment,
  type AppSettings,
  type DuesPayment,
  type Member,
} from "@/lib/db";
import { duesAmountFor, PAYMENT_METHODS, periodLabel } from "@/lib/dues";
import { notifyDuesPaymentRecorded } from "@/lib/push";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members: Member[];
  defaultMemberId?: string;
  period: string;
  settings: AppSettings;
  /** Existing payment when correcting; null when recording. */
  payment: DuesPayment | null;
  /**
   * True when a plain Member is recording their own dues: the member is fixed
   * to their own record, so the form cannot record for a class-mate.
   */
  selfOnly?: boolean;
  onSaved?: () => void;
}

function parseCedis(value: string): number {
  const parsed = parseFloat(value);
  if (Number.isNaN(parsed) || parsed < 0) return 0;
  return Math.round(parsed * 100);
}

export function DuesPaymentForm({
  open,
  onOpenChange,
  members,
  defaultMemberId,
  period,
  settings,
  payment,
  selfOnly = false,
  onSaved,
}: Props) {
  const perms = usePermissions();
  const [saving, setSaving] = useState(false);
  const due = useMemo(() => duesAmountFor(period, settings), [period, settings]);
  const active = useMemo(
    () =>
      members.filter((m) =>
        selfOnly ? m.id === defaultMemberId : m.membershipStatus === "active",
      ),
    [members, selfOnly, defaultMemberId],
  );

  const [memberId, setMemberId] = useState("");
  const [amountPaid, setAmountPaid] = useState("");
  const [method, setMethod] = useState("Cash");
  const [paidAt, setPaidAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState("");
  const [waived, setWaived] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (payment) {
      setMemberId(payment.memberId);
      setAmountPaid((payment.amountPaid / 100).toFixed(2));
      setMethod(payment.method === "Waived" ? "Cash" : payment.method);
      setPaidAt(payment.paidAt);
      setNotes(payment.notes);
      setWaived(!!payment.waived);
    } else {
      setMemberId(defaultMemberId ?? active[0]?.id ?? "");
      setAmountPaid((due / 100).toFixed(2));
      setMethod("Cash");
      setPaidAt(new Date().toISOString().slice(0, 10));
      setNotes("");
      setWaived(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, payment, defaultMemberId, due]);

  const handleSave = async () => {
    const amount = parseCedis(amountPaid);
    if (!waived && amount <= 0) {
      toast.error("Amount paid must be greater than zero");
      return;
    }
    setSaving(true);
    try {
      const actor = {
        name: perms.identityName,
        fullName: perms.identityFullName,
        email: perms.identityEmail,
        memberId: perms.linkedMember?.id ?? null,
      };
      if (payment) {
        await updateDuesPayment(
          payment.id,
          { amountPaid: amount, method, paidAt, notes, waived },
          actor,
        );
        toast.success("Payment corrected", {
          description: "The change is recorded in the audit log.",
        });
      } else {
        const record = await createDuesPayment(
          {
            memberId,
            period,
            amountDue: due,
            amountPaid: amount,
            method,
            paidAt,
            recordedBy: perms.identityFullName,
            notes,
            waived,
          },
          actor,
        );
        // The member's own devices hear about it, with the receipt detail.
        const notified = await notifyDuesPaymentRecorded(record.id);
        toast.success("Payment recorded", {
          description:
            notified > 0
              ? `${periodLabel(period)} — receipt issued, and the member was notified on ${notified} device${notified === 1 ? "" : "s"}.`
              : `${periodLabel(period)} — balance updates automatically.`,
        });
        // Cash that arrives for a period already closed by an accepted
        // submission cannot join that collection, so it is queued as a
        // delta-only supplement. Failing to draft one never loses the payment.
        try {
          const supplement = await draftLatePaymentSupplement(record, actor);
          if (supplement) {
            toast.info("Supplemental submission drafted", {
              description: `${periodLabel(record.period)} was already accepted — ${supplement.memberName}'s extra is queued for review, not re-submitted in full.`,
            });
          }
        } catch (error) {
          console.error("Supplement draft failed:", error);
        }
      }
      onSaved?.();
      onOpenChange(false);
    } catch (error) {
      toastFailure(error, "Recording a dues payment");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-mono">
            {payment ? "Correct payment" : "Record monthly dues"}
          </DialogTitle>
          <DialogDescription>
            {periodLabel(period)}
            {selfOnly
              ? " — recorded under your own name. A Class Leader can still correct or override it."
              : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="space-y-1.5">
            <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Member
            </Label>
            <Select
              value={memberId}
              onValueChange={setMemberId}
              disabled={!!payment || selfOnly}
            >
              <SelectTrigger>
                <SelectValue placeholder="Select member" />
              </SelectTrigger>
              <SelectContent>
                {active.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name} · {m.className || "No class"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Amount paid (GHS)
              </Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={amountPaid}
                onChange={(e) => setAmountPaid(e.target.value)}
                disabled={waived || !payment}
              />
              {!payment && (
                <p className="text-xs text-muted-foreground">
                  Fixed to the configured monthly dues.
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Method
              </Label>
              <Select value={method} onValueChange={setMethod} disabled={waived}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAYMENT_METHODS.map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Payment date
              </Label>
              <Input
                type="date"
                value={paidAt}
                onChange={(e) => setPaidAt(e.target.value)}
                disabled={waived}
              />
            </div>
            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={waived}
                  onCheckedChange={(c) => setWaived(c === true)}
                />
                Waive this period
              </label>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Notes
            </Label>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional — e.g. paid in two instalments"
              rows={2}
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button type="button" onClick={handleSave} disabled={saving}>
            {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
            {payment ? "Save correction" : waived ? "Waive dues" : "Record payment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
