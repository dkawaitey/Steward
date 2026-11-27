import { format } from "date-fns";
import { Loader2, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/lib/error-messages";

import { api } from "@/convex/_generated/api";
import { PageLoading } from "@/components/page-loading";
import { convex } from "@/lib/convex-client";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { usePermissions } from "@/hooks/use-permissions";
import { useSettings } from "@/hooks/use-settings";
import { changeDuesAmount, saveSettings } from "@/lib/db";
import { currentPeriod, periodLabel, shiftPeriod } from "@/lib/dues";

export default function DuesSettingsPage() {
  const settings = useSettings();
  const perms = usePermissions();
  const [saving, setSaving] = useState(false);
  const [amount, setAmount] = useState("");
  const [effective, setEffective] = useState(currentPeriod());
  const [reason, setReason] = useState("");
  const [instructions, setInstructions] = useState("");
  const [savedInstructions, setSavedInstructions] = useState(false);

  useEffect(() => {
    setInstructions(settings.paymentInstructions);
  }, [settings.paymentInstructions]);

  const handleChange = async () => {
    const parsed = Math.round(parseFloat(amount || "0") * 100);
    if (Number.isNaN(parsed) || parsed <= 0) {
      toast.error("Enter a valid dues amount");
      return;
    }
    setSaving(true);
    const previousAmount = settings.monthlyDues;
    try {
      await changeDuesAmount(
        parsed,
        effective,
        {
          name: perms.identityName,
          email: perms.identityEmail,
          memberId: perms.linkedMember?.id ?? null,
        },
        reason,
      );
      toast.success("Monthly dues updated", {
        description: `Effective ${periodLabel(effective)}. Historical records are unchanged.`,
      });
      // Notify every subscribed user about the change — best-effort.
      convex
        .mutation(api.push.triggerDuesChanged, {
          title: "Monthly dues updated",
          body: `Monthly dues changed from GHS ${(
            previousAmount / 100
          ).toFixed(2)} to GHS ${(parsed / 100).toFixed(2)}, effective ${periodLabel(
            effective,
          )}.`,
          url: "/dashboard/dues-settings",
        })
        .catch(() => {
          // Push delivery is best-effort.
        });
      setAmount("");
      setReason("");
    } catch (error) {
      toastFailure(error, "Updating the dues amount");
    } finally {
      setSaving(false);
    }
  };

  const handleInstructions = async () => {
    setSaving(true);
    try {
      await saveSettings({ paymentInstructions: instructions.trim() });
      setSavedInstructions(true);
      setTimeout(() => setSavedInstructions(false), 2000);
      toast.success("Payment instructions saved", {
        description: "Used in dues reminders sent by Class Leaders.",
      });
    } catch (error) {
      toastFailure(error, "Saving payment instructions");
    } finally {
      setSaving(false);
    }
  };

  const history = [...settings.duesHistory].sort((a, b) =>
    b.effectiveFrom.localeCompare(a.effectiveFrom),
  );

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <div className="grid gap-5 sm:gap-6 lg:grid-cols-2">
        <Card className="shadow-none">
          <CardHeader className="px-4 sm:px-6">
            <CardTitle className="text-sm font-semibold tracking-tight">
              Current monthly dues
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 px-4 sm:px-6">
            <div className="flex flex-wrap items-baseline gap-x-2 rounded-md border bg-muted/40 px-4 py-3 font-mono text-sm">
              <span>
                GHS{" "}
                <span className="text-xl font-bold">
                  {(settings.monthlyDues / 100).toFixed(2)}
                </span>
              </span>
              <span className="text-muted-foreground">/ member / month</span>
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                New amount (GHS)
              </Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="10.00"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Effective from
              </Label>
              <Select value={effective} onValueChange={setEffective}>
                <SelectTrigger className="font-mono text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[0, 1, 2].map((n) => (
                    <SelectItem key={n} value={shiftPeriod(currentPeriod(), n)}>
                      {periodLabel(shiftPeriod(currentPeriod(), n))}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Reason for the change
              </Label>
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Approved at the finance committee meeting"
                rows={2}
              />
            </div>
            <div className="flex justify-end">
              <Button
                type="button"
                onClick={handleChange}
                disabled={saving}
                className="w-full sm:w-auto"
              >
                {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
                Update monthly dues
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardHeader className="px-4 sm:px-6">
            <CardTitle className="text-sm font-semibold tracking-tight">
              Change history
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {history.length === 0 ? (
              <p className="px-4 pb-4 text-sm text-muted-foreground">
                No changes yet — the current amount is the baseline.
              </p>
            ) : (
              <>
                {/* Phones get stacked rows: four nowrap columns (the amount
                    transfer alone is ~20 characters) only fit by scrolling
                    sideways inside the card. */}
                <ul className="divide-y sm:hidden">
                  {history.map((h, i) => (
                    <li key={i} className="px-4 py-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-mono text-[10px] tracking-wider text-muted-foreground uppercase">
                          {periodLabel(h.effectiveFrom)}
                        </span>
                        <span className="shrink-0 font-mono text-xs tabular-nums">
                          GHS {(h.previousAmount / 100).toFixed(2)} →{" "}
                          {(h.newAmount / 100).toFixed(2)}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-xs text-muted-foreground">
                        {h.changedBy}
                        {h.reason ? ` · ${h.reason}` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
                <div className="hidden sm:block">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Effective
                    </TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Amount
                    </TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      By
                    </TableHead>
                    <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Reason
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.map((h, i) => (
                    <TableRow key={i}>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {periodLabel(h.effectiveFrom)}
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">
                        GHS {(h.previousAmount / 100).toFixed(2)} → GHS{" "}
                        {(h.newAmount / 100).toFixed(2)}
                      </TableCell>
                      <TableCell className="text-xs">{h.changedBy}</TableCell>
                      <TableCell className="max-w-[160px] truncate text-xs text-muted-foreground">
                        {h.reason}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="shadow-none">
        <CardHeader className="px-4 sm:px-6">
          <CardTitle className="text-sm font-semibold tracking-tight">
            Payment instructions
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 px-4 sm:px-6">
          <Textarea
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            rows={3}
          />
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={handleInstructions}
              disabled={saving}
              className="w-full sm:w-auto"
            >
              {savedInstructions ? (
                <span className="text-income">Saved ✓</span>
              ) : saving ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : (
                <Save className="mr-2 size-4" />
              )}
              {!savedInstructions && "Save instructions"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
