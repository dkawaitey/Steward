import { BellRing, Loader2, Mail, RotateCcw, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useMutation, useQuery } from "convex/react";

import { api } from "@/convex/_generated/api";
import {
  DEFAULT_NOTIFICATION_PREFS,
  NOTIFICATION_EVENTS,
  type NotificationEventId,
  type NotificationPrefs,
} from "@/convex/notificationCore";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { syncPushSubscription, usePushNotifications } from "@/lib/push";
import { showErrorNotice, toastFailure } from "@/lib/error-messages";

/**
 * Notifications — personal, not administrative.
 *
 * Any signed-in user can open this page and decide what reaches them, on this
 * device and by email. The device switch is local to the browser or installed
 * app (a push subscription belongs to one device); the event switches belong to
 * the account (see convex/notificationPrefs.ts) and are saved as you change
 * them, like every other edit in Steward.
 */
export default function NotificationsPage() {
  const prefs = useQuery(api.notificationPrefs.myNotificationPrefs);
  const savePrefs = useMutation(api.notificationPrefs.saveNotificationPrefs);

  const push = usePushNotifications();
  const [events, setEvents] = useState<NotificationPrefs | null>(null);
  const [savingId, setSavingId] = useState<NotificationEventId | null>(null);

  // Adopt what the server holds, except while a switch is mid-save — its echo
  // would otherwise snap the toggle back for a moment.
  useEffect(() => {
    if (!prefs || savingId) return;
    setEvents(prefs.events);
  }, [prefs, savingId]);

  // A device can still say "on" locally after its server-side subscription row
  // was pruned, and then no alert ever arrives. Re-save it on each visit.
  useEffect(() => {
    if (!push.enabled) return;
    void syncPushSubscription();
  }, [push.enabled]);

  const current = events ?? prefs?.events ?? DEFAULT_NOTIFICATION_PREFS;

  const pushStatusText = () => {
    if (!push.supported)
      return "This browser can't receive notifications — try the installed app on a phone or desktop.";
    if (push.enabled)
      return "Reminders and alerts arrive on this device even when the app is closed.";
    if (push.permission === "denied")
      return "Notifications are blocked for this site — allow them in your browser settings, then switch on.";
    return "Switch on to receive Steward alerts on this device.";
  };

  const handlePushToggle = (on: boolean) => {
    void push.toggle(on).then((result) => {
      if (result === "ok") return;
      if (result === "denied") {
        toast.error("Notifications are blocked", {
          description:
            "Allow notifications for this site in your browser settings.",
        });
      } else if (result === "unconfigured") {
        toast.warning("Push isn't configured yet", {
          description:
            "An Administrator must add VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in the app Keys tab.",
        });
      } else if (result === "unsupported") {
        toast.error("Not supported in this browser");
      } else {
        // The reason (transport, subscription) is already in the Error Log.
        showErrorNotice();
      }
    });
  };

  const persist = async (next: NotificationPrefs, id: NotificationEventId | null) => {
    const previous = current;
    setEvents(next);
    setSavingId(id);
    try {
      await savePrefs({ events: next });
      const label = NOTIFICATION_EVENTS.find((e) => e.id === id)?.label;
      toast.success("Notification settings saved", {
        description: id && label
          ? `${label} is now ${next[id] ? "on" : "off"} for your account.`
          : "Your choices apply on every device you sign in from.",
      });
    } catch (error) {
      setEvents(previous);
      toastFailure(error, "Saving notification settings");
    } finally {
      setSavingId(null);
    }
  };

  const toggleEvent = (id: NotificationEventId, on: boolean) =>
    persist({ ...current, [id]: on }, id);

  const anyOff = NOTIFICATION_EVENTS.some((event) => !current[event.id]);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="mt-1 text-2xl font-bold tracking-tight">Notifications</h1>

      <Card className="shadow-none">
        <CardHeader>
          <CardTitle className="text-sm font-semibold tracking-tight">
            This device
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10">
              <Smartphone className="size-4 text-primary" />
            </div>
            <div>
              <p className="text-sm font-medium">
                {push.supported
                  ? push.enabled
                    ? "Notifications are on for this device"
                    : "Notifications are off for this device"
                  : "Notifications are not supported in this browser"}
              </p>
              <p className="mt-0.5 max-w-md text-xs leading-5 text-muted-foreground">
                {pushStatusText()}
              </p>
            </div>
          </div>
          {push.supported && (
            <Switch
              checked={push.enabled}
              disabled={push.busy}
              onCheckedChange={handlePushToggle}
            />
          )}
        </CardContent>
      </Card>

      <Card className="shadow-none">
        <CardHeader>
          <CardTitle className="text-sm font-semibold tracking-tight">
            What reaches me
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {prefs === undefined ? (
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Loading your preferences…
              </div>
              <p className="text-xs leading-5 text-muted-foreground">
                If you are offline, these choices can't be loaded or changed
                right now — the settings you saved last time still apply.
              </p>
            </div>
          ) : (
            <>
              <div className="divide-y rounded-lg border">
                {NOTIFICATION_EVENTS.map((event) => (
                  <div
                    key={event.id}
                    className="flex items-center justify-between gap-4 p-4"
                  >
                    <div>
                      <p className="text-sm font-medium">{event.label}</p>
                      <p className="mt-0.5 max-w-md text-xs leading-5 text-muted-foreground">
                        {event.summary}
                      </p>
                    </div>
                    <Switch
                      checked={current[event.id]}
                      disabled={savingId === event.id}
                      onCheckedChange={(on) => toggleEvent(event.id, on)}
                      aria-label={event.label}
                    />
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!anyOff || savingId !== null}
                  onClick={() =>
                    persist({ ...DEFAULT_NOTIFICATION_PREFS }, null)
                  }
                >
                  <RotateCcw className="mr-2 size-3.5" />
                  Turn everything on
                </Button>
                {prefs.updatedAt && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    last saved{" "}
                    {new Date(prefs.updatedAt).toLocaleString("en-GB")}
                  </span>
                )}
              </div>

              <p className="text-xs leading-5 text-muted-foreground">
                An event switched off is silent on both channels — no app
                notification and no email. Nothing is hidden from you: every
                record stays in the app and in the audit log.
              </p>
            </>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-none">
        <CardHeader>
          <CardTitle className="text-sm font-semibold tracking-tight">
            Where they arrive
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center gap-2 text-sm">
            <Mail className="size-4 text-muted-foreground" />
            {prefs?.email ? (
              <span className="font-mono text-xs">{prefs.email}</span>
            ) : (
              <span className="text-xs text-muted-foreground">
                No email on your login account — ask an Administrator to add one.
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="font-mono text-[10px] uppercase"
            >
              {push.supported ? "push available" : "push unsupported"}
            </Badge>
            {prefs && (
              <Badge
                variant="outline"
                className={
                  prefs.pushConfigured
                    ? "border-income/40 font-mono text-[10px] uppercase text-income"
                    : "border-warning/40 font-mono text-[10px] uppercase text-warning"
                }
              >
                {prefs.pushConfigured
                  ? "app notifications configured"
                  : "app notifications not configured"}
              </Badge>
            )}
            {prefs && (
              <Badge
                variant="outline"
                className={
                  prefs.emailConfigured
                    ? "border-income/40 font-mono text-[10px] uppercase text-income"
                    : "border-warning/40 font-mono text-[10px] uppercase text-warning"
                }
              >
                {prefs.emailConfigured
                  ? "email configured"
                  : "email not configured"}
              </Badge>
            )}
          </div>
          {prefs && !prefs.pushConfigured && (
            <p className="text-xs leading-5 text-muted-foreground">
              App notifications need VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in
              the app Keys tab. Until then, email is the only channel.
            </p>
          )}
          <div className="flex items-start gap-3 rounded-lg border border-dashed bg-muted/20 p-4">
            <BellRing className="mt-0.5 size-4 shrink-0 text-primary" />
            <p className="text-xs leading-5 text-muted-foreground">
              Turning notifications on is per device, so repeat it on your phone
              as well as your computer. Your choices on this page follow your
              account everywhere.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
