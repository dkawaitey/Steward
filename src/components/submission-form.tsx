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
import { CLASSES } from "@/lib/constants";
import { createSubmission, type DuesPayment, type Member } from "@/lib/db";
import { classDuesSummaries, currentPeriod, periodLabel, shiftPeriod } from "@/lib/dues";
import { fmtGHS } from "@/lib/currency";
import type { AppSettings } from "@/lib/db";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members: Member[];
  payments: DuesPayment[];
  settings: AppSettings;
  /** Fixed class when the user is a Class Leader; otherwise selectable. */
  fixedClass?: string;
  period: string;
  onSaved?: () => void;
}

export function SubmissionForm({
  open,
  onOpenChange,
  members,
  payments,
  settings,
  fixedClass,
  period,
  onSaved,
}: Props) {
  const perms = usePermissions();
  const [saving, setSaving] = useState(false);
  const [className, setClassName] = useState(fixedClass ?? CLASSES[0]);
  const [selectedPeriod, setSelectedPeriod] = useState(period);
  const [submittedAmount, setSubmittedAmount] = useState("0");
  const [notes, setNotes] = useState("");

  const summary = useMemo(() => {
    if (!className) return null;
    return (
      classDuesSummaries(members, payments, selectedPeriod, settings).find(
        (c) => c.className === className,
      ) ?? null
    );
  }, [className, members, payments, selectedPeriod, settings]);

  useEffect(() => {
    if (!open) return;
    setClassName(fixedClass ?? CLASSES[0]);
    setSelectedPeriod(period);
    setSubmittedAmount(summary ? (summary.collected / 100).toFixed(2) : "0");
    setNotes("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, fixedClass]);

  useEffect(() => {
    if (summary && open) {
      setSubmittedAmount((summary.collected / 100).toFixed(2));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary?.collected, open]);

  const handleSave = async () => {
    if (!className) {
      toast.error("Select a class");
      return;
    }
    const parsed = parseFloat(submittedAmount);
    if (Number.isNaN(parsed) || parsed < 0) {
      toast.error("Enter a valid submitted amount");
      return;
    }
    setSaving(true);
    try {
      const expected = summary?.expected ?? 0;
      const amount = Math.round(parsed * 100);
      await createSubmission(
        {
          className,
          period: selectedPeriod,
          memberCount: summary?.activeMembers ?? 0,
          expected,
          actualCollected: summary?.collected ?? 0,
          submittedAmount: amount,
          outstanding: expected - amount,
          notes,
          submittedBy: perms.identityFullName,
          submittedAt: new Date().toISOString().slice(0, 10),
        },
        {
          name: perms.identityName,
          fullName: perms.identityFullName,
          email: perms.identityEmail,
          memberId: perms.linkedMember?.id ?? null,
        },
      );
      toast.success("Submission draft created", {
        description:
          "Submit it when you are ready — the Treasurer will review it.",
      });
      onSaved?.();
      onOpenChange(false);
    } catch (error) {
      toastFailure(error, "Creating a class submission");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-mono">New class submission</DialogTitle>
          <DialogDescription>{periodLabel(selectedPeriod)}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="space-y-1.5">
            <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Class
            </Label>
            <Select
              value={className}
              onValueChange={setClassName}
              disabled={!!fixedClass}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CLASSES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c} Class
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Period
            </Label>
            <Select
              value={selectedPeriod}
              onValueChange={setSelectedPeriod}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <SelectItem key={n} value={shiftPeriod(currentPeriod(), -n)}>
                    {periodLabel(shiftPeriod(currentPeriod(), -n))}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {summary && (
            <div className="grid grid-cols-3 gap-3 rounded-md border bg-muted/40 p-3 font-mono text-xs">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  Expected
                </p>
                <p className="mt-0.5 tabular-nums">{fmtGHS(summary.expected)}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  Collected
                </p>
                <p className="mt-0.5 tabular-nums">
                  {fmtGHS(summary.collected)}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  Members
                </p>
                <p className="mt-0.5 tabular-nums">
                  {summary.activeMembers}
                </p>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Amount being submitted (GHS)
            </Label>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={submittedAmount}
              onChange={(e) => setSubmittedAmount(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Notes
            </Label>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes for the Treasurer"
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
            Save draft
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
