import { useCallback, useState } from "react";

import { api } from "@/convex/_generated/api";
import { convex } from "./convex-client";
import { logFailure } from "./error-messages";

/**
 * Client-side web-push plumbing for Steward.
 *
 * The browser needs the VAPID *public* key to subscribe (served from Convex
 * so it is never hard-coded in the bundle), and the subscription is stored
 * server-side keyed by the signed-in user. Enabling is per-device: each
 * browser/phone installs its own subscription.
 */

const ENABLED_KEY = "steward:push-enabled";

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/** applicationServerKey must be a Uint8Array of the raw VAPID key bytes. */
function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function toBase64(buffer: ArrayBuffer | null): string {
  if (!buffer) return "";
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return window.btoa(binary);
}

/** The VAPID public key for this deployment, or null if not configured. */
export async function getPushPublicKey(): Promise<string | null> {
  try {
    return await convex.query(api.push.getPublicKey);
  } catch (error) {
    logFailure("Push notifications: reading the public key", error);
    return null;
  }
}

export type EnableResult =
  | "ok"
  | "unsupported"
  | "denied"
  | "unconfigured"
  | "error";

/**
 * Register the service worker, request permission, subscribe this device and
 * store the subscription. Returns a status the UI can turn into a message.
 */
/** Subscribe this device (reusing an existing subscription) and store it. */
async function storeSubscription(
  registration: ServiceWorkerRegistration,
  publicKey: string,
): Promise<boolean> {
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }
  await convex.mutation(api.push.saveSubscription, {
    endpoint: subscription.endpoint,
    p256dh: toBase64(subscription.getKey("p256dh")),
    auth: toBase64(subscription.getKey("auth")),
    // Lets the delivery log name the device ("Chrome · Android") instead of
    // showing an anonymous endpoint.
    userAgent: navigator.userAgent,
  });
  return true;
}

export async function enablePush(): Promise<EnableResult> {
  if (!isPushSupported()) return "unsupported";
  try {
    const registration = await navigator.serviceWorker.register("/sw.js");
    const publicKey = await getPushPublicKey();
    if (!publicKey) return "unconfigured";

    const permission = await Notification.requestPermission();
    if (permission !== "granted") return "denied";

    await storeSubscription(registration, publicKey);
    localStorage.setItem(ENABLED_KEY, "1");
    return "ok";
  } catch (error) {
    logFailure("Push notifications: enabling this device", error);
    return "error";
  }
}

/**
 * Re-save this device's subscription when notifications are already enabled.
 *
 * A server-side subscription row can disappear on its own — the browser rotates
 * the endpoint, the push service reports it as dead and the delivery action
 * prunes it, or the deployment is restored — while this browser keeps its
 * permission and its local "enabled" flag. The device would then claim to be
 * subscribed while nothing arrives. Called when the Notifications page opens,
 * so the row is recreated without the user having to toggle anything.
 */
export async function syncPushSubscription(): Promise<boolean> {
  if (!isPushSupported() || getPushPermission() !== "granted") return false;
  try {
    const publicKey = await getPushPublicKey();
    if (!publicKey) return false;
    const registration = await navigator.serviceWorker.ready;
    await storeSubscription(registration, publicKey);
    return true;
  } catch (error) {
    logFailure("Push notifications: re-saving this device", error);
    return false;
  }
}

/** Unsubscribe this device and remove its subscription server-side. */
export async function disablePush(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      await convex.mutation(api.push.removeSubscription, {
        endpoint: subscription.endpoint,
      });
      await subscription.unsubscribe();
    }
  } catch (error) {
    // Registration or cleanup failed — best effort, but leave a trace.
    logFailure("Push notifications: disabling this device", error);
  }
  try {
    localStorage.removeItem(ENABLED_KEY);
  } catch {
    // storage unavailable
  }
}

export function getPushEnabledLocal(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}

export function getPushPermission(): NotificationPermission | "unsupported" {
  return typeof Notification !== "undefined"
    ? Notification.permission
    : "unsupported";
}

/**
 * Tell a member their dues payment was recorded or corrected.
 *
 * Called by whoever took the cash, right after the payment is saved. Best
 * effort on purpose: the money is already booked, so a delivery problem must
 * never look like a failed save. Returns how many devices and email addresses
 * were notified.
 */
export interface DuesPaymentNoticeResult {
  devices: number;
  emails: number;
}

export async function notifyDuesPaymentRecorded(
  paymentId: string,
  updated = false,
): Promise<DuesPaymentNoticeResult> {
  try {
    const result = await convex.mutation(api.push.triggerDuesPayment, {
      paymentId,
      ...(updated ? { updated: true } : {}),
    });
    return { devices: result?.queued ?? 0, emails: result?.emails ?? 0 };
  } catch (error) {
    logFailure("Push notifications: dues payment recorded", error);
    return { devices: 0, emails: 0 };
  }
}

/**
 * Settings-toggle hook: tracks whether this device is subscribed and toggles
 * the subscription on/off.
 */
export function usePushNotifications() {
  const [enabled, setEnabled] = useState(getPushEnabledLocal);
  const [busy, setBusy] = useState(false);
  const supported = isPushSupported();
  const permission = getPushPermission();

  const toggle = useCallback(async (want: boolean): Promise<EnableResult> => {
    setBusy(true);
    try {
      if (want) {
        const result = await enablePush();
        if (result === "ok") setEnabled(true);
        return result;
      }
      await disablePush();
      setEnabled(false);
      return "ok";
    } finally {
      setBusy(false);
    }
  }, []);

  return { supported, enabled, busy, permission, toggle };
}
