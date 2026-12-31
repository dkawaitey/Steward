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
import {
  consecutiveRecordedPeriods,
  duesAmountFor,
  PAYMENT_METHODS,
  periodLabel,
  REACTIVATION_PAY_COUNT,
  shiftPeriod,
} from "@/lib/dues";
import { notifyDuesPaymentRecorded } from "@/lib/push";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members: Member[];
  defaultMemberId?: string;
  period: string;
  settings: AppSettings;
  /** Every dues payment on the page, used to show reactivation progress. */
  payments: DuesPayment[];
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
  payments,
  payment,
  selfOnly = false,
  onSaved,
}: Props) {
  const perms = usePermissions();
  const [saving, setSaving] = useState(false);
  const due = useMemo(() => duesAmountFor(period, settings), [period, settings]);
  // Inactive members stay selectable: recording their dues is the only way a
  // member the dormancy rule put out gets back on the register. Active members
  // come first, because paying for an inactive one is the exception.
  const selectable = useMemo(() => {
    const list = members.filter((m) =>
      m.deletedAt === null && (selfOnly ? m.id === defaultMemberId : true),
    );
    const rank = (m: Member) => (m.membershipStatus === "active" ? 0 : 1);
    return [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }, [members, selfOnly, defaultMemberId]);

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
      setMemberId(defaultMemberId ?? selectable[0]?.id ?? "");
      setAmountPaid((due / 100).toFixed(2));
      setMethod("Cash");
      setPaidAt(new Date().toISOString().slice(0, 10));
      setNotes("");
      setWaived(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, payment, defaultMemberId, due]);

  const selectedMember = selectable.find((m) => m.id === memberId);

  // How many months before this one are already covered, so the note under the
  // picker says whether saving this payment is what brings a dormant member
  // back. The month being recorded is counted separately: its row does not
  // exist yet while recording, and already exists while correcting.
  const priorCovered = useMemo(() => {
    if (!selectedMember || selectedMember.membershipStatus !== "inactive") return 0;
    return consecutiveRecordedPeriods(
      selectedMember,
      payments,
      shiftPeriod(period, -1),
      { maxPeriods: REACTIVATION_PAY_COUNT },
    ).length;
  }, [selectedMember, payments, period]);

  const notifiedBy = (notified: { devices: number; emails: number }) =>
    [
      notified.devices > 0
        ? `${notified.devices} device${notified.devices === 1 ? "" : "s"}`
        : null,
      notified.emails > 0
        ? `${notified.emails} email${notified.emails === 1 ? "" : "s"}`
        : null,
    ].filter((part): part is string => part !== null);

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
        // The member hears about the corrected figures too, with the same
        // receipt detail the recording notice carried.
        const notified = await notifyDuesPaymentRecorded(payment.id, true);
        const notifiedParts = notifiedBy(notified);
        toast.success("Payment corrected", {
          description:
            notifiedParts.length > 0
              ? `The change is recorded in the audit log, and the member was notified by ${notifiedParts.join(" and ")}.`
              : "The change is recorded in the audit log.",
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
        // The member's own devices and email hear about it, with the receipt detail.
        const notified = await notifyDuesPaymentRecorded(record.id);
        const notifiedParts = notifiedBy(notified);
        toast.success("Payment recorded", {
          description:
            notifiedParts.length > 0
              ? `${periodLabel(period)} — receipt issued, and the member was notified by ${notifiedParts.join(" and ")}.`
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
                {selectable.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name} · {m.className || "No class"}
                    {m.membershipStatus === "inactive" ? " · inactive" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedMember?.membershipStatus === "inactive" && (
              <p className="text-xs text-muted-foreground">
                {selectedMember.membershipStatusManual
                  ? "Inactive — set by hand, so only an Administrator can put them back on the active register."
                  : waived
                    ? `Inactive — a waiver records the period, but reactivation needs ${REACTIVATION_PAY_COUNT} consecutive recorded periods.`
                    : priorCovered > 0
                      ? `Inactive — ${priorCovered} of ${REACTIVATION_PAY_COUNT} consecutive periods already covered. This payment makes ${Math.min(priorCovered + 1, REACTIVATION_PAY_COUNT)}${priorCovered + 1 >= REACTIVATION_PAY_COUNT ? " and returns them to the active register" : ""}.`
                      : `Inactive — ${REACTIVATION_PAY_COUNT} consecutive recorded periods are needed to return to the active register; this payment is the first.`}
              </p>
            )}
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
