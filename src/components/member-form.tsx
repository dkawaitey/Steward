import { Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/lib/error-messages";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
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
import { useAllMembers } from "@/hooks/use-members";
import { CLASSES, GENDERS, MINISTRY_POSITIONS } from "@/lib/constants";
import {
  classLeaderFor,
  countsAsClassLeader,
  currentPeriod,
  otherClassLeaders,
  periodLabel,
  shiftPeriod,
} from "@/lib/dues";
import { CLASS_LEADER_ELIGIBLE_ROLES, roleForPosition } from "@/lib/roles";
import {
  createMember,
  generateMembershipId,
  updateMember,
  type Member,
  type MemberInput,
} from "@/lib/db";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Existing member when editing; null when creating. */
  member: Member | null;
  onSaved?: () => void;
}

export function MemberForm({ open, onOpenChange, member, onSaved }: Props) {
  const perms = usePermissions();
  const isClassLeader = perms.effectiveIsClassLeader;
  const addingAsClassLeader = isClassLeader && !member;
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<MemberInput>({
    name: "",
    gender: "",
    phone: "",
    email: "",
    location: "",
    className: "",
    position: "Member",
    membershipStatus: "active",
    membershipDate: new Date().toISOString().slice(0, 10),
    duesStartPeriod: currentPeriod(),
    notes: "",
    alsoClassLeader: false,
  });

  const allMembers = useAllMembers();
  // Administrator, Finance Head and Treasurer may also serve as Class Leader
  // of their class — the checkbox below is offered only for those positions.
  const alsoClassLeaderEligible =
    CLASS_LEADER_ELIGIBLE_ROLES.includes(roleForPosition(form.position));
  const idPreview = useMemo(
    () =>
      generateMembershipId(
        { location: form.location, membershipDate: form.membershipDate },
        allMembers,
      ),
    [form.location, form.membershipDate, allMembers],
  );

  // The three answers to "when does this member start paying?": back-billed to
  // the start of their joining year, from the month they joined, or the month
  // after. Any of them can be overridden with the month picker below.
  const joinPeriod = (form.membershipDate || new Date().toISOString()).slice(0, 7);
  const backfillPeriod = `${joinPeriod.slice(0, 4)}-01`;
  const billingChoices = [
    // Joining in January makes "previous months" and "joining month" the same
    // period — one chip is enough.
    ...(backfillPeriod < joinPeriod
      ? [{ value: backfillPeriod, label: "Previous months" }]
      : []),
    { value: joinPeriod, label: "Joining month" },
    { value: shiftPeriod(joinPeriod, 1), label: "Next month" },
  ];
  const billedFrom = form.duesStartPeriod ?? joinPeriod;

  useEffect(() => {
    if (!open) return;
    if (member) {
      setForm({
        name: member.name,
        gender: member.gender,
        phone: member.phone,
        email: member.email,
        location: member.location,
        className: member.className,
        position: member.leadershipPosition || "Member",
        membershipStatus: member.membershipStatus,
        membershipDate: member.membershipDate,
        // Records written before billing start existed default to the month
        // they joined, which is what they were being charged from anyway.
        duesStartPeriod:
          member.duesStartPeriod ||
          (member.membershipDate || currentPeriod()).slice(0, 7),
        notes: member.notes,
        alsoClassLeader: member.alsoClassLeader,
      });
    } else {
      setForm({
        name: "",
        gender: "",
        phone: "",
        email: "",
        location: "",
        className: addingAsClassLeader ? perms.classScope ?? "" : "",
        position: "Member",
        membershipStatus: "active",
        membershipDate: new Date().toISOString().slice(0, 10),
        duesStartPeriod: currentPeriod(),
        notes: "",
        alsoClassLeader: false,
      });
    }
  }, [open, member, addingAsClassLeader, perms.classScope]);

  const set = <K extends keyof MemberInput>(key: K, value: MemberInput[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error("Full name is required");
      return;
    }
    // A class should have one Class Leader: two would make the "Received by"
    // on its dues receipts ambiguous. The register still saves — the receipt
    // already picks the same leader deterministically — but the person saving
    // is told, so a duplicate role can be corrected.
    const existingLeader = member
      ? countsAsClassLeader(member) && member.className === form.className
      : false;
    const otherLeaders = existingLeader
      ? []
      : otherClassLeaders(allMembers, {
          id: member?.id ?? null,
          className: form.className,
          leadershipPosition: form.position,
          alsoClassLeader: form.alsoClassLeader,
        });
    const projected = [
      ...allMembers.filter((m) => m.id !== member?.id),
      {
        id: member?.id ?? "pending",
        memberId: member?.memberId ?? "",
        name: form.name.trim(),
        className: form.className,
        leadershipPosition: form.position,
        alsoClassLeader: form.alsoClassLeader ?? false,
        createdAt: member?.createdAt ?? Date.now(),
        deletedAt: null,
      },
    ];
    const receiptLeader = otherLeaders.length
      ? classLeaderFor(projected, form.className)
      : null;
    setSaving(true);
    try {
      const actor = {
        name: perms.identityName,
        email: perms.identityEmail,
        memberId: perms.linkedMember?.id ?? null,
      };
      if (member) {
        await updateMember(member.id, form, actor);
        toast.success("Member updated", {
          description:
            "The position and class apply once this member is linked to a login account.",
        });
      } else {
        await createMember(form, actor);
        toast.success("Member added to the directory", {
          description:
            billedFrom < currentPeriod()
              ? `Dues billed from ${periodLabel(billedFrom)} — any month already accepted is topped up by a supplemental submission.`
              : `Dues billed from ${periodLabel(billedFrom)}.`,
        });
      }
      if (receiptLeader) {
        toast.warning(`${form.className} would have two Class Leaders`, {
          description: `${otherLeaders.map((m) => m.name).join(", ")} already ${
            otherLeaders.length === 1 ? "leads" : "lead"
          } ${form.className}. Dues receipts will keep crediting ${receiptLeader.name} as "Received by" — edit the register if only one should lead.`,
        });
      }
      onSaved?.();
      onOpenChange(false);
    } catch (error) {
      toastFailure(error, "Saving a member");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-mono">
            {member ? "Edit member" : "Add member"}
          </DialogTitle>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Full name *
              </Label>
              <Input
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                placeholder="e.g. Ama Serwaa"
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Membership ID (auto)
              </Label>
              <Input
                value={member ? member.memberId : idPreview}
                readOnly
                className="bg-muted/40 font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Gender
              </Label>
              <Select value={form.gender} onValueChange={(v) => set("gender", v)}>
                <SelectTrigger>
                  <SelectValue placeholder="Select" />
                </SelectTrigger>
                <SelectContent>
                  {GENDERS.map((g) => (
                    <SelectItem key={g} value={g}>
                      {g}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Class
              </Label>
              <Select
                value={form.className}
                onValueChange={(v) => set("className", v)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select class" />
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
                Ministry position
              </Label>
              <Select
                value={form.position}
                onValueChange={(v) => {
                  set("position", v);
                  if (
                    !CLASS_LEADER_ELIGIBLE_ROLES.includes(
                      roleForPosition(v),
                    )
                  ) {
                    set("alsoClassLeader", false);
                  }
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MINISTRY_POSITIONS.map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {alsoClassLeaderEligible && (
              <div className="flex items-end pb-1 sm:col-span-2">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={!!form.alsoClassLeader}
                    onCheckedChange={(c) => set("alsoClassLeader", c === true)}
                  />
                  Also serves as Class Leader of{" "}
                  {form.className || "their class"}
                </label>
              </div>
            )}
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Membership status
              </Label>
              <Select
                value={form.membershipStatus}
                onValueChange={(v) =>
                  set("membershipStatus", v as "active" | "inactive")
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="inactive">Inactive</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Date joined
              </Label>
              <Input
                type="date"
                value={form.membershipDate}
                onChange={(e) => set("membershipDate", e.target.value)}
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Dues billed from
              </Label>
              <div className="flex flex-wrap gap-1.5">
                {billingChoices.map((choice) => (
                  <Button
                    key={choice.label}
                    type="button"
                    size="sm"
                    variant={billedFrom === choice.value ? "default" : "outline"}
                    className="h-7 font-mono text-[10px] tracking-wide uppercase"
                    onClick={() => set("duesStartPeriod", choice.value)}
                  >
                    {choice.label}
                  </Button>
                ))}
              </div>
              <Input
                type="month"
                value={billedFrom}
                onChange={(e) => set("duesStartPeriod", e.target.value || null)}
              />
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Dues are expected from {periodLabel(billedFrom)}. Earlier months
                read as not billed, and a late payment for a month that was
                already accepted is queued as a supplemental submission.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Phone / WhatsApp
              </Label>
              <Input
                value={form.phone}
                onChange={(e) => set("phone", e.target.value)}
                placeholder="024 000 0000"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Email
              </Label>
              <Input
                type="email"
                value={form.email}
                onChange={(e) => set("email", e.target.value)}
                placeholder="member@gym.example"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Area
              </Label>
              <Input
                value={form.location}
                onChange={(e) => set("location", e.target.value)}
                placeholder="e.g. Adjikpo"
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Notes
              </Label>
              <Textarea
                value={form.notes}
                onChange={(e) => set("notes", e.target.value)}
                placeholder="Optional notes about this member"
                rows={2}
              />
            </div>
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
            {member ? "Save changes" : "Add member"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
