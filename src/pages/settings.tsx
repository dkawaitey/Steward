import {
  BellRing,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  Trash2,
  Unlink,
  Unplug,
  X,
} from "lucide-react";
import { format } from "date-fns";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import {
  errorNoticeText,
  logFailure,
  showErrorNotice,
  toastFailure,
} from "@/lib/error-messages";
import { useAction, useMutation, useQuery } from "convex/react";

import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { PageLoading } from "@/components/page-loading";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { useMembers } from "@/hooks/use-members";
import { usePermissions } from "@/hooks/use-permissions";
import { useSettings } from "@/hooks/use-settings";
import { useActiveTransactions, useTransactionsLoaded } from "@/hooks/use-transactions";
import { downloadBlob } from "@/lib/download";
import { ROLE_LABELS, roleForPosition, scopeLabel } from "@/lib/roles";
import {
  clearAllData,
  clearSelectedData,
  exportDatabase,
  previewClearData,
  linkAccount,
  saveSettings,
  unlinkAccount,
  type ClearableCollection,
  type Member,
} from "@/lib/db";

function downloadText(content: string, filename: string) {
  downloadBlob(new Blob([content], { type: "application/json" }), filename);
}

/** The record types the "clear selected data" tool offers, in display order. */
const CLEAR_TARGETS: {
  collection: ClearableCollection;
  label: string;
  description: string;
}[] = [
  {
    collection: "transactions",
    label: "Transactions",
    description:
      "Income and expense entries, with their comments and attachments — including recycle-bin copies.",
  },
  {
    collection: "receipts",
    label: "Receipts",
    description:
      "Issued receipt records. Their verification codes stop verifying.",
  },
  {
    collection: "dues",
    label: "Dues payments",
    description: "Recorded monthly dues payments and waivers.",
  },
  {
    collection: "submissions",
    label: "Class submissions",
    description:
      "Monthly collections submitted by Class Leaders, including pending ones.",
  },
  {
    collection: "budgets",
    label: "Budgets",
    description: "Planned budget lines.",
  },
  {
    collection: "members",
    label: "Member directory",
    description:
      "Member records, leadership positions and linked login identities.",
  },
];

function CategoryEditor({
  title,
  categories,
  placeholder,
  value,
  onValueChange,
  onAdd,
  onRemove,
}: {
  title: string;
  categories: string[];
  placeholder: string;
  value: string;
  onValueChange: (value: string) => void;
  onAdd: () => void;
  onRemove: (name: string) => void;
}) {
  return (
    <div>
      <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
        {title}
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {categories.map((category) => (
          <span
            key={category}
            className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-1 font-mono text-xs"
          >
            {category}
            <button
              type="button"
              onClick={() => onRemove(category)}
              className="text-muted-foreground transition-colors hover:text-expense"
              aria-label={`Remove ${category}`}
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <Input
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          placeholder={placeholder}
          className="h-8 flex-1 font-mono text-xs"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onAdd();
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 shrink-0"
          onClick={onAdd}
        >
          <Plus className="mr-1 size-3.5" />
          Add
        </Button>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const loaded = useTransactionsLoaded();
  const settings = useSettings();
  const active = useActiveTransactions();
  const members = useMembers();
  const pushStatus = useQuery(api.push.notificationStatus);

  const [ministryName, setMinistryName] = useState(settings.ministryName);
  const [incomeCats, setIncomeCats] = useState<string[]>(
    settings.incomeCategories,
  );
  const [expenseCats, setExpenseCats] = useState<string[]>(
    settings.expenseCategories,
  );
  const [newIncome, setNewIncome] = useState("");
  const [newExpense, setNewExpense] = useState("");
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Record types ticked in the "clear selected data" tool. */
  const [clearTargets, setClearTargets] = useState<ClearableCollection[]>([]);
  const [clearingSelected, setClearingSelected] = useState(false);
  const [driveEmail, setDriveEmail] = useState(
    settings.driveDestinationEmail,
  );
  const [driveFolder, setDriveFolder] = useState(settings.driveFolder);
  const [driveFolderId, setDriveFolderId] = useState(settings.driveFolderId);
  const [testingDrive, setTestingDrive] = useState(false);
  const [deviceBusy, setDeviceBusy] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  /** A device-code connection the Administrator has started but not finished. */
  const [deviceCode, setDeviceCode] = useState<{
    userCode: string;
    verificationUrl: string;
    expiresAt: number;
    interval: number;
    error: string | null;
  } | null>(null);

  const perms = usePermissions();
  const accounts = useQuery(api.users.listUsers);
  const removeUserAccount = useMutation(api.users.removeUserAccount);
  const [linkTargets, setLinkTargets] = useState<Record<string, string>>({});
  const [removingAccountId, setRemovingAccountId] = useState<string | null>(
    null,
  );
  const driveStatus = useQuery(
    api.drive.status,
    perms.isAdmin ? {} : "skip",
  );
  const checkDrive = useAction(api.driveNode.checkConnection);
  const startDeviceAuth = useAction(api.driveNode.startDeviceAuth);
  const pollDeviceAuth = useAction(api.driveNode.pollDeviceAuth);
  const cancelDeviceAuth = useAction(api.driveNode.cancelDeviceAuth);
  const disconnectDrive = useMutation(api.drive.disconnect);

  const linkedByEmail = useMemo(() => {
    const map = new Map<string, Member>();
    for (const m of members) {
      if (m.accountLinkedEmail) {
        map.set(m.accountLinkedEmail.trim().toLowerCase(), m);
      }
    }
    return map;
  }, [members]);

  const linkableMembers = useMemo(
    () => members.filter((m) => !m.accountLinkedEmail),
    [members],
  );

  const accountsWithEmail = useMemo(
    () => (accounts ?? []).filter((a) => !!a.email?.trim()),
    [accounts],
  );

  const actor = {
    name: perms.identityName,
    email: perms.identityEmail,
    memberId: perms.linkedMember?.id ?? null,
  };

  const handleLinkAccount = async (accountId: string, memberId: string) => {
    const account = accountsWithEmail.find((a) => a.id === accountId);
    const member = members.find((m) => m.id === memberId);
    if (!account || !member || !account.email) return;
    try {
      await linkAccount(member.id, account.email, account.name, actor);
      setLinkTargets((previous) => {
        const next = { ...previous };
        delete next[accountId];
        return next;
      });
      toast.success("Account linked", {
        description: `${account.email} is now the login identity for ${member.name}.`,
      });
    } catch (error) {
      toastFailure(error, "Linking a login account");
    }
  };

  const handleRemoveAccount = async (account: {
    id: Id<"users">;
    email: string | null;
    name: string | null;
  }) => {
    setRemovingAccountId(account.id);
    try {
      const result = await removeUserAccount({ userId: account.id });
      toast.success("Login account removed", {
        description: result?.unlinkedMemberName
          ? `${account.email} no longer has access. ${result.unlinkedMemberName} was unlinked and can be linked again.`
          : `${account.email} no longer has access to Steward.`,
      });
    } catch (error) {
      toastFailure(error, "Removing a login account");
    } finally {
      setRemovingAccountId(null);
    }
  };

  const handleUnlinkAccount = async (member: Member) => {
    try {
      await unlinkAccount(member.id, actor);
      toast.success("Account unlinked", {
        description: `${member.name} no longer has a linked login identity.`,
      });
    } catch (error) {
      toastFailure(error, "Unlinking a login account");
    }
  };

  useEffect(() => {
    setMinistryName(settings.ministryName);
    setIncomeCats(settings.incomeCategories);
    setExpenseCats(settings.expenseCategories);
    setDriveEmail(settings.driveDestinationEmail);
    setDriveFolder(settings.driveFolder);
    setDriveFolderId(settings.driveFolderId);
  }, [settings]);

  const usedCategories = new Set(active.map((t) => t.category));

  const addCategory = (
    list: string[],
    setList: (value: string[]) => void,
    value: string,
    setValue: (value: string) => void,
    typeLabel: string,
  ) => {
    const name = value.trim();
    if (!name) return;
    if (list.some((c) => c.toLowerCase() === name.toLowerCase())) {
      toast.error("Category already exists");
      return;
    }
    setList([...list, name]);
    setValue("");
    toast.success(`${typeLabel} category added`, {
      description: `“${name}” will appear in the ${typeLabel.toLowerCase()} form.`,
    });
  };

  const removeCategory = (
    list: string[],
    setList: (value: string[]) => void,
    name: string,
  ) => {
    if (usedCategories.has(name)) {
      toast.error("Category is in use", {
        description:
          "Existing records use this category. Move them to another one before removing it.",
      });
      return;
    }
    setList(list.filter((c) => c !== name));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveSettings({
        ministryName: ministryName.trim() || "Gethsemane Youth Ministry",
        incomeCategories: incomeCats.map((c) => c.trim()).filter(Boolean),
        expenseCategories: expenseCats.map((c) => c.trim()).filter(Boolean),
      });
      toast.success("Settings saved", {
        description:
          "Your team preferences are saved to the shared ledger.",
      });
    } catch (error) {
      toastFailure(error, "Saving settings");
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    setBusy(true);
    try {
      const json = await exportDatabase();
      const date = new Date().toISOString().slice(0, 10);
      downloadText(json, `steward-backup-${date}.json`);
      toast.success("Ledger exported", {
        description: "A JSON backup was downloaded to your device.",
      });
    } catch (error) {
      toastFailure(error, "Exporting the ledger");
    } finally {
      setBusy(false);
    }
  };

  const handleDriveSave = async () => {
    setSaving(true);
    try {
      await saveSettings({
        driveDestinationEmail: driveEmail.trim(),
        driveFolder: driveFolder.trim(),
        driveFolderId: driveFolderId.trim(),
      });
      toast.success("Google Drive destination saved", {
        description: driveFolderId.trim()
          ? "Reports upload into the folder you pasted."
          : driveFolder.trim()
            ? `Reports upload into "${driveFolder.trim()}".`
            : "Reports upload into Steward Reports.",
      });
    } catch (error) {
      toastFailure(error, "Saving the Google Drive destination");
    } finally {
      setSaving(false);
    }
  };

  /** Verify the ministry's Google credentials and report the account back. */
  const handleDriveTest = async () => {
    setTestingDrive(true);
    try {
      const result = await checkDrive({});
      if (result.ok) {
        toast.success("Google Drive connected", {
          description: result.account
            ? `Uploads run as ${result.account}.`
            : "The credentials worked.",
        });
      } else {
        logFailure("Google Drive: checking the connection", result.error);
        showErrorNotice();
      }
    } catch (error) {
      toastFailure(error, "Testing the Google Drive connection");
    } finally {
      setTestingDrive(false);
    }
  };

  /**
   * Start a device-code connection: Steward asks Google for a short code the
   * Administrator types at google.com/device. No redirect URI involved, and the
   * refresh token never touches the browser.
   */
  const handleDeviceStart = async () => {
    setDeviceBusy(true);
    try {
      const result = await startDeviceAuth({});
      if (!result.ok) {
        logFailure("Google Drive: starting the connection", result.error);
        showErrorNotice();
        return;
      }
      setDeviceCode({
        userCode: result.userCode,
        verificationUrl: result.verificationUrl,
        expiresAt: result.expiresAt,
        interval: result.interval,
        error: null,
      });
      toast.success("Code ready", {
        description: `Enter ${result.userCode} at ${result.verificationUrl}.`,
      });
    } catch (error) {
      toastFailure(error, "Starting the Google Drive connection");
    } finally {
      setDeviceBusy(false);
    }
  };

  const handleDeviceCopy = async () => {
    if (!deviceCode) return;
    try {
      await navigator.clipboard.writeText(deviceCode.userCode);
      toast.success("Code copied", {
        description: "Paste it at google.com/device.",
      });
    } catch {
      toast.error("Could not copy", {
        description: `Type the code instead: ${deviceCode.userCode}`,
      });
    }
  };

  const handleDeviceCancel = async () => {
    setDeviceCode(null);
    try {
      await cancelDeviceAuth({});
    } catch {
      // Nothing to clean up client-side — the code simply expires at Google.
    }
  };

  /** Forget the in-app Google access (never touches Keys-tab credentials). */
  const handleDriveDisconnect = async () => {
    setDisconnecting(true);
    try {
      const result = await disconnectDrive({});
      // With Keys-tab credentials still present, uploads continue on those —
      // saying otherwise would be a lie an Administrator could act on wrongly.
      const fallback = driveStatus?.hasEnvironmentToken ?? false;
      toast.success(
        result.removed
          ? "Google Drive disconnected"
          : "Nothing to disconnect",
        {
          description: result.removed
            ? fallback
              ? "Uploads now use the token in the Keys tab."
              : "Reports can no longer be uploaded until it is connected again."
            : "Steward had no Google access of its own saved.",
        },
      );
    } catch (error) {
      toastFailure(error, "Disconnecting Google Drive");
    } finally {
      setDisconnecting(false);
    }
  };

  // Poll while a code is outstanding. The server decides the pace (Google can
  // ask us to slow down), and a closed dialog stops polling because the effect
  // is keyed on the code itself.
  const activeDeviceCode = deviceCode?.userCode ?? null;
  const devicePollSeconds = deviceCode?.interval ?? 5;
  useEffect(() => {
    if (!activeDeviceCode) return;
    let cancelled = false;
    let timer: number | undefined;

    const tick = async () => {
      try {
        const result = await pollDeviceAuth({});
        if (cancelled) return;
        if (result.status === "pending") {
          timer = window.setTimeout(tick, Math.max(result.interval, 3) * 1000);
          return;
        }
        if (result.status === "connected") {
          setDeviceCode(null);
          toast.success("Google Drive connected", {
            description: result.account
              ? `Reports upload as ${result.account}.`
              : "The connection is live.",
          });
          if (result.limitedScope) {
            toast.warning("Limited Google access worth checking", {
              description:
                "The granted access only covers files Steward creates, so a pasted Folder ID may be unreachable. Leave it empty to use the named folder.",
            });
          }
          return;
        }
        if (result.status === "expired") {
          setDeviceCode(null);
          toast.error("The code expired", {
            description: "Start the connection again for a fresh code.",
          });
          return;
        }
        if (result.status === "denied") {
          setDeviceCode(null);
          toast.error("Access was denied", {
            description: "That Google account did not allow access.",
          });
          return;
        }
        if (result.status === "error") {
          logFailure("Google Drive: checking approval", result.error);
          setDeviceCode((current) =>
            current && !current.error
              ? { ...current, error: errorNoticeText() }
              : current,
          );
          timer = window.setTimeout(
            tick,
            Math.max(devicePollSeconds, 3) * 1000,
          );
          return;
        }
        // "none": the handshake is gone (cancelled elsewhere) — stop quietly.
        setDeviceCode(null);
      } catch (error) {
        if (cancelled) return;
        logFailure("Google Drive: checking approval", error);
        setDeviceCode((current) =>
          current && !current.error
            ? { ...current, error: errorNoticeText() }
            : current,
        );
        timer = window.setTimeout(tick, Math.max(devicePollSeconds, 3) * 1000);
      }
    };

    timer = window.setTimeout(tick, Math.max(devicePollSeconds, 3) * 1000);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [activeDeviceCode, devicePollSeconds, pollDeviceAuth]);

  const handleClear = async () => {
    setBusy(true);
    try {
      await clearAllData();
      toast.success("Ledger cleared", {
        description:
          "All records — including the recycle bin — were erased from the shared ledger.",
      });
    } catch (error) {
      toastFailure(error, "Clearing the ledger");
    } finally {
      setBusy(false);
    }
  };

  const clearedLabels = CLEAR_TARGETS.filter((target) =>
    clearTargets.includes(target.collection),
  ).map((target) => target.label);

  // What the wipe would really remove, including records linked to the ticked
  // types — shown before confirming so nothing is orphaned by surprise.
  const clearPreview = useMemo(
    () => previewClearData(clearTargets),
    [clearTargets],
  );

  const handleClearSelected = async () => {
    if (clearTargets.length === 0) return;
    setClearingSelected(true);
    try {
      const result = await clearSelectedData(clearTargets);
      toast.success("Selected data cleared", {
        description: `${clearedLabels.join(", ")} erased from the shared ledger${
          result.deleted > 0
            ? ` — ${result.deleted} record${result.deleted === 1 ? "" : "s"} removed${
                result.linked > 0
                  ? `, including ${result.linked} linked record${result.linked === 1 ? "" : "s"} that would otherwise have been left pointing at nothing`
                  : ""
              }.`
            : "."
        }`,
      });
      setClearTargets([]);
    } catch (error) {
      toastFailure(error, "Clearing the selected data");
    } finally {
      setClearingSelected(false);
    }
  };

  if (!loaded) return <PageLoading />;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">
          Admin &amp; Settings
        </h1>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="text-sm font-semibold tracking-tight">
              Ministry profile
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Ministry name
              </Label>
              <Input
                value={ministryName}
                onChange={(e) => setMinistryName(e.target.value)}
                placeholder="Gethsemane Youth Ministry"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setMinistryName(settings.ministryName)}
                disabled={saving}
              >
                Reset
              </Button>
              <Button type="button" onClick={handleSave} disabled={saving}>
                {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
                Save changes
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="text-sm font-semibold tracking-tight">
              Categories
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            <CategoryEditor
              title="Income categories"
              categories={incomeCats}
              placeholder="e.g. Harvest Offering"
              value={newIncome}
              onValueChange={setNewIncome}
              onAdd={() =>
                addCategory(
                  incomeCats,
                  setIncomeCats,
                  newIncome,
                  setNewIncome,
                  "Income",
                )
              }
              onRemove={(name) =>
                removeCategory(incomeCats, setIncomeCats, name)
              }
            />
            <CategoryEditor
              title="Expense categories"
              categories={expenseCats}
              placeholder="e.g. Choir Costumes"
              value={newExpense}
              onValueChange={setNewExpense}
              onAdd={() =>
                addCategory(
                  expenseCats,
                  setExpenseCats,
                  newExpense,
                  setNewExpense,
                  "Expense",
                )
              }
              onRemove={(name) =>
                removeCategory(expenseCats, setExpenseCats, name)
              }
            />
            <div className="flex justify-end">
              <Button type="button" onClick={handleSave} disabled={saving}>
                {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
                Save changes
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="shadow-none">
        <CardHeader>
          <CardTitle className="text-sm font-semibold tracking-tight">
            Notifications
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10">
              <BellRing className="size-4 text-primary" />
            </div>
            <div>
              <p className="text-sm font-medium">
                Each account manages its own alerts
              </p>
              <p className="mt-0.5 max-w-md text-xs leading-5 text-muted-foreground">
                Alerts are personal settings, not an administrative one — open
                Notifications to switch them on for this device or stop an
                event reaching you.
              </p>
            </div>
          </div>
          <Button type="button" variant="outline" asChild>
            <Link to="/dashboard/notifications">Open notifications</Link>
          </Button>
        </CardContent>
      </Card>

      {perms.isAdmin && pushStatus && (
        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="text-sm font-semibold tracking-tight">
              Delivery status
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="rounded-md border border-dashed border-muted-foreground/20 bg-muted/30 p-3">
              <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs">
                <span>
                  VAPID keys: {pushStatus.vapidConfigured ? (
                    <span className="text-income">configured</span>
                  ) : (
                    <span className="text-destructive">missing — notifications will not deliver</span>
                  )}
                </span>
                <span>Subscriptions: {pushStatus.totalSubscriptions}</span>
                <span>Linked to members: {pushStatus.linkedToMembers}</span>
                <span>
                  Email: {pushStatus.emailConfigured ? (
                    <span className="text-income">configured</span>
                  ) : (
                    <span className="text-muted-foreground">not configured</span>
                  )}
                </span>
                <span>
                  Email delivery webhook:{" "}
                  {pushStatus.emailWebhookConfigured ? (
                    <span className="text-income">configured</span>
                  ) : (
                    <span className="text-muted-foreground">not configured</span>
                  )}
                </span>
                <span>
                  SMS: {pushStatus.smsConfigured ? (
                    <span className="text-income">configured</span>
                  ) : (
                    <span className="text-muted-foreground">not configured</span>
                  )}
                </span>
                <span>
                  Automatic reminders:{" "}
                  <span className="text-income">{pushStatus.autoSchedule}</span>
                </span>
                <span>
                  Last automatic run:{" "}
                  {pushStatus.lastAutoRun
                    ? `${new Date(pushStatus.lastAutoRun.ranAt).toLocaleString("en-GB")} · ${pushStatus.lastAutoRun.emails} email · ${pushStatus.lastAutoRun.pushes} push`
                    : "not yet"}
                </span>
                {pushStatus.monthlySchedule && (
                  <>
                    <span>
                      Monthly report:{" "}
                      <span className="text-income">
                        {pushStatus.monthlySchedule}
                      </span>
                    </span>
                    <span>
                      Last monthly report:{" "}
                      {pushStatus.lastMonthlyReport
                        ? pushStatus.lastMonthlyReport.skipped
                          ? `${new Date(pushStatus.lastMonthlyReport.ranAt).toLocaleString("en-GB")} · not sent — ${pushStatus.lastMonthlyReport.skipped}`
                          : `${new Date(pushStatus.lastMonthlyReport.ranAt).toLocaleString("en-GB")} · ${pushStatus.lastMonthlyReport.emails} email`
                        : "not yet"}
                    </span>
                  </>
                )}
              </div>
              {!pushStatus.vapidConfigured && (
                <p className="mt-1 text-[11px] text-destructive">
                  An Administrator must add VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in the Keys tab.
                </p>
              )}
              {(!pushStatus.emailConfigured || !pushStatus.smsConfigured) && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Email and SMS reminders stay off until BREVO_API_KEY,
                  BREVO_EMAIL_FROM and BREVO_SMS_API_KEY are set in the Keys
                  tab. Push and the copy-and-send options keep working without
                  them.
                </p>
              )}
              {pushStatus.totalSubscriptions > 0 && pushStatus.linkedToMembers === 0 && (
                <p className="mt-1 text-[11px] text-warning">
                  Subscriptions exist but none are linked to member records. Ensure each member\'s email matches their linked account email.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="shadow-none">
        <CardHeader>            <CardTitle className="text-sm font-semibold tracking-tight">
              User management
            </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {accounts === undefined ? (
            <div className="flex items-center gap-2 px-6 py-6 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Loading login accounts…
            </div>
          ) : accountsWithEmail.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">
              No login accounts found yet. The first account to sign in is
              automatically the initial Administrator; every other account
              appears here so you can link it to a member.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    User
                  </TableHead>
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Linked member
                  </TableHead>
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Ministry position
                  </TableHead>
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Class
                  </TableHead>
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    System role
                  </TableHead>
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Account status
                  </TableHead>
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Permission scope
                  </TableHead>
                  <TableHead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Actions
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {accountsWithEmail.map((account) => {
                  const email = account.email!.trim().toLowerCase();
                  const linked = linkedByEmail.get(email) ?? null;
                  const role = linked
                    ? roleForPosition(linked.leadershipPosition)
                    : "none";
                  return (
                    <TableRow key={account.id}>
                      <TableCell>
                        <p className="font-mono text-xs">{account.email}</p>
                        {account.name && (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {account.name}
                          </p>
                        )}
                      </TableCell>
                      <TableCell>
                        {linked ? (
                          <span className="text-sm font-medium">
                            {linked.name}
                            <span className="ml-1.5 font-mono text-[10px] text-muted-foreground">
                              {linked.memberId}
                            </span>
                          </span>
                        ) : (
                          <span className="font-mono text-[10px] text-warning">
                            Not linked
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">
                        {linked ? linked.leadershipPosition || "—" : "—"}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {linked ? linked.className || "—" : "—"}
                      </TableCell>
                      <TableCell>
                        {linked ? (
                          <Badge
                            variant="outline"
                            className="font-mono text-[10px] uppercase"
                          >
                            {linked.alsoClassLeader
                              ? `${ROLE_LABELS[role]} + Class Leader`
                              : ROLE_LABELS[role]}
                          </Badge>
                        ) : (
                          <span className="font-mono text-[10px] text-muted-foreground">
                            No access
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        {linked ? (
                          <Badge
                            variant="outline"
                            className="border-income/30 bg-income/10 font-mono text-[10px] uppercase text-income"
                          >
                            Linked
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="border-warning/30 bg-warning/10 font-mono text-[10px] uppercase text-warning"
                          >
                            Not linked
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-[10px] text-muted-foreground">
                        {linked
                          ? scopeLabel(
                              linked.leadershipPosition,
                              linked.className,
                              linked.alsoClassLeader,
                            )
                          : "—"}
                      </TableCell>
                      <TableCell>
                        {perms.isAdmin ? (
                          <div className="flex items-center gap-1">
                            {linked ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 font-mono text-xs"
                                onClick={() => handleUnlinkAccount(linked)}
                              >
                                <Unlink className="mr-1 size-3" />
                                unlink
                              </Button>
                            ) : linkableMembers.length === 0 ? (
                              <span className="font-mono text-[10px] text-muted-foreground">
                                No unlinked members
                              </span>
                            ) : (
                              <div className="flex items-center gap-2">
                                <Select
                                  value={linkTargets[account.id] ?? ""}
                                  onValueChange={(memberId) =>
                                    setLinkTargets((previous) => ({
                                      ...previous,
                                      [account.id]: memberId,
                                    }))
                                  }
                                >
                                  <SelectTrigger className="h-8 w-44 font-mono text-xs">
                                    <SelectValue placeholder="Pick a member" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {linkableMembers.map((m) => (
                                      <SelectItem
                                        key={m.id}
                                        value={m.id}
                                        className="font-mono text-xs"
                                      >
                                        {m.name} · {m.memberId}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-8 font-mono text-xs"
                                  disabled={!linkTargets[account.id]}
                                  onClick={() =>
                                    handleLinkAccount(
                                      account.id,
                                      linkTargets[account.id],
                                    )
                                  }
                                >
                                  <Link2 className="mr-1 size-3" />
                                  link
                                </Button>
                              </div>
                            )}
                            {perms.identityEmail?.trim().toLowerCase() ===
                            email ? (
                              <span className="px-2 font-mono text-[10px] text-muted-foreground">
                                you
                              </span>
                            ) : (
                              <AlertDialog>
                                <AlertDialogTrigger asChild>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-2 font-mono text-xs text-expense hover:bg-expense/10 hover:text-expense"
                                    disabled={removingAccountId === account.id}
                                  >
                                    {removingAccountId === account.id ? (
                                      <Loader2 className="mr-1 size-3 animate-spin" />
                                    ) : (
                                      <Trash2 className="mr-1 size-3" />
                                    )}
                                    remove
                                  </Button>
                                </AlertDialogTrigger>
                                <AlertDialogContent>
                                  <AlertDialogHeader>
                                    <AlertDialogTitle className="font-mono">
                                      Remove this login account?
                                    </AlertDialogTitle>
                                    <AlertDialogDescription>
                                      {account.email} will lose access to
                                      Steward on every device — its sessions,
                                      verification codes and device
                                      notifications are deleted. Member records
                                      and financial entries are untouched, and
                                      the email can sign in again later if this
                                      was a mistake.
                                    </AlertDialogDescription>
                                  </AlertDialogHeader>
                                  <AlertDialogFooter>
                                    <AlertDialogCancel>
                                      Cancel
                                    </AlertDialogCancel>
                                    <AlertDialogAction
                                      onClick={() =>
                                        handleRemoveAccount(account)
                                      }
                                      className="bg-destructive text-white hover:bg-destructive/90"
                                    >
                                      Remove account
                                    </AlertDialogAction>
                                  </AlertDialogFooter>
                                </AlertDialogContent>
                              </AlertDialog>
                            )}
                          </div>
                        ) : (
                          <span className="font-mono text-[10px] text-muted-foreground">
                            Admin only
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {perms.isAdmin && (
        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="text-sm font-semibold tracking-tight">
              Google Drive uploads
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="outline"
                className={
                  driveStatus?.configured
                    ? "border-income/40 text-income"
                    : "border-warning/40 text-warning"
                }
              >
                {driveStatus === undefined
                  ? "checking…"
                  : driveStatus.configured
                    ? "connected"
                    : "not connected"}
              </Badge>
              {driveStatus?.account && (
                <span className="font-mono text-[10px] text-muted-foreground">
                  {driveStatus.account}
                </span>
              )}
              {driveStatus?.credentialSource && (
                <span className="font-mono text-[10px] text-muted-foreground">
                  {driveStatus.credentialSource === "environment"
                    ? "keys tab"
                    : "app connection"}
                  {driveStatus.credentialSource === "app" &&
                    driveStatus.hasEnvironmentToken &&
                    " · keys tab as backup"}
                </span>
              )}
              {driveStatus?.lastUpload && (
                <span className="font-mono text-[10px] text-muted-foreground">
                  last upload {format(driveStatus.lastUpload.at, "d MMM yyyy, HH:mm")}
                  {""}
                  {driveStatus.lastUpload.source === "environment" &&
                    " · via keys tab"}
                </span>
              )}
            </div>

            {driveStatus && !driveStatus.configured && (
              <p className="text-xs leading-5 text-muted-foreground">
                Add{" "}
                <span className="font-mono text-[10px] text-foreground">
                  {driveStatus.missingKeys.join(", ")}
                </span>{" "}
                in the app Keys tab for the destination Google account — create
                an OAuth client in Google Cloud with the Drive API enabled, then
                mint a refresh token for that account. Reports upload into the
                folder below; the credentials never reach the browser.
              </p>
            )}
            {driveStatus?.checkError && (
              <p className="text-xs leading-5 text-expense">
                {driveStatus.checkError}
              </p>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Destination Google account
                </Label>
                <Input
                  value={driveEmail}
                  onChange={(e) => setDriveEmail(e.target.value)}
                  placeholder="financeteam@gmail.com"
                  type="email"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Folder name
                </Label>
                <Input
                  value={driveFolder}
                  onChange={(e) => setDriveFolder(e.target.value)}
                  placeholder="Steward Reports"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Folder ID (wins over the name)
              </Label>
              <Input
                value={driveFolderId}
                onChange={(e) => setDriveFolderId(e.target.value)}
                placeholder="Paste from the folder's Drive URL"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" onClick={handleDriveSave} disabled={saving}>
                {saving ? (
                  <Loader2 className="mr-2 size-4 animate-spin" />
                ) : (
                  <Download className="mr-2 size-4" />
                )}
                Save destination
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleDriveTest}
                disabled={testingDrive || !driveStatus?.configured}
              >
                {testingDrive && (
                  <Loader2 className="mr-2 size-4 animate-spin" />
                )}
                Test connection
              </Button>
              {driveStatus?.canDisconnect && (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-expense hover:bg-expense/10 hover:text-expense"
                  onClick={handleDriveDisconnect}
                  disabled={disconnecting}
                >
                  {disconnecting ? (
                    <Loader2 className="mr-2 size-4 animate-spin" />
                  ) : (
                    <Unplug className="mr-2 size-4" />
                  )}
                  Disconnect
                </Button>
              )}
            </div>

            <div className="space-y-3 rounded-lg border border-border/60 bg-muted/20 p-4">
              <div className="flex items-center gap-2">
                <KeyRound className="size-4 text-income" />
                <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Connect with a code (no redirect URL)
                </p>
              </div>

              {deviceCode ? (
                <div className="space-y-3">
                  <p className="text-xs leading-5 text-muted-foreground">
                    Open{" "}
                    <a
                      href={deviceCode.verificationUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-income underline underline-offset-2"
                    >
                      {deviceCode.verificationUrl}
                    </a>{" "}
                    on any device, sign in as the destination Google account, and
                    enter this code:
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="select-all rounded-md border border-income/40 bg-income/10 px-4 py-2 font-mono text-lg tracking-[0.25em] text-income">
                      {deviceCode.userCode}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="font-mono text-xs"
                      onClick={handleDeviceCopy}
                    >
                      <Copy className="mr-1 size-3" />
                      copy
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="font-mono text-xs"
                      asChild
                    >
                      <a
                        href={deviceCode.verificationUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <ExternalLink className="mr-1 size-3" />
                        open
                      </a>
                    </Button>
                  </div>
                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="size-3 animate-spin" />
                    Waiting for approval — valid until{" "}
                    {format(deviceCode.expiresAt, "HH:mm")}. Keep this page open.
                  </p>
                  {deviceCode.error && (
                    <p className="text-xs leading-5 text-expense">
                      {deviceCode.error}
                    </p>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="font-mono text-xs"
                    onClick={handleDeviceCancel}
                  >
                    <X className="mr-1 size-3" />
                    cancel
                  </Button>
                </div>
              ) : driveStatus?.deviceReady ? (
                <div className="space-y-3">
                  <p className="text-xs leading-5 text-muted-foreground">
                    Skips the OAuth Playground and its redirect URL entirely:
                    Steward shows a short code, you approve it in your own
                    browser, and the access token is stored on the server.
                    Google only allows per-file Drive access here, so reports go
                    into Steward's own folder — leave the Folder ID empty.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleDeviceStart}
                    disabled={deviceBusy}
                  >
                    {deviceBusy ? (
                      <Loader2 className="mr-2 size-4 animate-spin" />
                    ) : (
                      <KeyRound className="mr-2 size-4" />
                    )}
                    Show me a code
                  </Button>
                </div>
              ) : (
                <p className="text-xs leading-5 text-muted-foreground">
                  The in-app connection needs a second OAuth client of type{" "}
                  <span className="font-mono text-[10px] text-foreground">
                    TVs and Limited Input devices
                  </span>{" "}
                  in Google Cloud (Google refuses the device flow for
                  Web-application clients). Add its ID and secret as{" "}
                  <span className="font-mono text-[10px] text-foreground">
                    {(driveStatus?.deviceKeysMissing ?? []).join(", ")}
                  </span>{" "}
                  in the app Keys tab — or keep using the Playground token
                  above.
                </p>
              )}
            </div>

            {driveStatus?.scopes && !driveStatus.canUseExistingFolder && (
              <p className="text-xs leading-5 text-warning">
                The saved Google access is scoped to{" "}
                <span className="font-mono text-[10px]">
                  {driveStatus.scopes}
                </span>
                , which only covers files Steward created itself — a Folder ID
                pasted from My Drive will not be visible. Leave the Folder ID
                empty so reports use the named folder Steward owns.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {perms.canUseDataTools && (
        <Card className="border-expense/30 shadow-none">
        <CardHeader>
          <CardTitle className="text-sm font-semibold tracking-tight">
            Data tools
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <Button
            type="button"
            variant="outline"
            className="h-auto flex-col items-start gap-1 p-4"
            onClick={handleExport}
            disabled={busy}
          >
            <span className="flex items-center gap-2 text-sm font-medium">
              {busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Download className="size-4" />
              )}
              Export ledger
            </span>
          </Button>

          <div className="space-y-3 border-t pt-4">
            <div>
              <p className="text-sm font-medium">Clear selected data</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Erase only the record types you tick. Everything you leave
                unticked — including the audit trail and ministry settings —
                stays untouched.
              </p>
            </div>
            <div className="space-y-1.5">
              {CLEAR_TARGETS.map((target) => {
                const checked = clearTargets.includes(target.collection);
                return (
                  <label
                    key={target.collection}
                    className="flex cursor-pointer items-start gap-3 rounded-md border p-3 hover:bg-muted/50"
                  >
                    <Checkbox
                      className="mt-0.5"
                      checked={checked}
                      onCheckedChange={(value) =>
                        setClearTargets((current) =>
                          value === true
                            ? [...current, target.collection]
                            : current.filter((c) => c !== target.collection),
                        )
                      }
                      disabled={clearingSelected}
                    />
                    <span className="flex flex-col gap-0.5">
                      <span className="text-sm font-medium">
                        {target.label}
                      </span>
                      <span className="text-xs leading-4 text-muted-foreground">
                        {target.description}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="border-expense/40 bg-expense/5 text-expense hover:bg-expense/10"
                  disabled={clearingSelected || clearTargets.length === 0}
                >
                  <Trash2 className="mr-2 size-3.5" />
                  Clear selected data
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle className="font-mono">
                    Clear the selected data?
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently erases only what you ticked — across every
                    device, including the recycle bin. The audit trail keeps a
                    record of the wipe. Export a backup first if you might need
                    this data again.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <ul className="my-2 space-y-1.5 text-sm">
                  {clearedLabels.map((label) => (
                    <li key={label} className="flex items-center gap-2">
                      <span className="size-1.5 rounded-full bg-expense" />
                      {label}
                    </li>
                  ))}
                </ul>
                {clearPreview.linked.length > 0 && (
                  <div className="rounded-md border border-warning/40 bg-warning/5 p-3">
                    <p className="text-xs font-medium text-warning">
                      Linked records will be erased with them
                    </p>
                    <ul className="mt-1.5 space-y-1 text-xs leading-5 text-muted-foreground">
                      {clearPreview.linked.map((entry) => (
                        <li key={`${entry.collection}-${entry.explanation}`}>
                          {entry.count}{" "}
                          {entry.count === 1 ? "record" : "records"} —{" "}
                          {entry.explanation}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {clearPreview.unlink.length > 0 && (
                  <p className="rounded-md border border-border bg-muted/40 p-3 text-xs leading-5 text-muted-foreground">
                    {clearPreview.unlink.length} record
                    {clearPreview.unlink.length === 1 ? "" : "s"} will be kept
                    but lose their link to an erased record.
                  </p>
                )}
                {clearTargets.includes("transactions") && (
                  <p className="rounded-md border border-border bg-muted/40 p-3 text-xs leading-5 text-muted-foreground">
                    Class submissions keep their current state. An accepted
                    submission whose income was posted here will show as not yet
                    in the ledger, so it can be posted again from Submissions.
                  </p>
                )}
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={clearingSelected}>
                    Cancel
                  </AlertDialogCancel>
                  <AlertDialogAction
                    onClick={handleClearSelected}
                    disabled={clearingSelected}
                    className="bg-destructive text-white hover:bg-destructive/90"
                  >
                    {clearingSelected ? "Clearing…" : "Clear selected data"}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>

          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                type="button"
                variant="outline"
                className="h-auto flex-col items-start gap-1 border-expense/40 bg-expense/5 p-4 text-left hover:bg-expense/10"
                disabled={busy || clearingSelected}
              >
                <span className="flex items-center gap-2 text-sm font-medium text-expense">
                  Clear all data
                </span>
  
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle className="font-mono">
                  Clear the entire ledger?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  This permanently erases every record in the shared ledger —
                  across every device, including the recycle bin. Export a
                  backup first if you might need the data again.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  onClick={handleClear}
                  disabled={busy}
                  className="bg-destructive text-white hover:bg-destructive/90"
                >
                  {busy ? "Clearing…" : "Clear all data"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardContent>
        </Card>
      )}
    </div>
  );
}
