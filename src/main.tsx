import '@vly-ai/integrations';
import { Toaster } from "@/components/ui/sonner";
import { RequireAuth } from "@/components/RequireAuth";
import { useAuth } from "@/hooks/use-auth";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import React, { StrictMode, useEffect, useState, lazy, Suspense } from "react";
import { convex } from "./lib/convex-client";
import {
  errorNotice,
  logFailure,
  type ErrorNotice,
} from "./lib/error-messages";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import "./index.css";

const CHUNK_RETRY_KEY = "steward:chunk-retry";

/**
 * Lazy route loader that survives a deploy while the app is cached.
 *
 * After we ship a new build, an already-installed PWA can still be holding the
 * previous index.html, whose hashed route chunks no longer exist on the server.
 * Importing one then rejects and the screen dies. We reload once (per session)
 * to pick up the fresh bundle instead.
 */
function lazyRoute<T extends React.ComponentType<Record<string, unknown>>>(
  factory: () => Promise<{ default: T }>,
) {
  return lazy(() =>
    factory().catch((error) => {
      let retried = false;
      try {
        retried = sessionStorage.getItem(CHUNK_RETRY_KEY) === "1";
        if (!retried) sessionStorage.setItem(CHUNK_RETRY_KEY, "1");
      } catch {
        /* storage unavailable — fall through without reloading */
      }
      if (!retried) window.location.reload();
      throw error;
    }),
  );
}

// Lazy load route components for better code splitting
//
// The editor toolbar is dev-tooling only: loading it lazily keeps its
// framer-motion + snapdom dependencies out of the first bundle, so the app
// paints as soon as React is ready instead of after the toolbar downloads.
const VlyToolbar = lazy(() => import("../vly-toolbar-readonly.tsx"));
const Landing = lazyRoute(() => import("./pages/Landing.tsx"));
const AuthPage = lazyRoute(() => import("./pages/Auth.tsx"));
const AppShell = lazyRoute(() => import("./components/app-shell"));
const Overview = lazyRoute(() => import("./pages/overview"));
const Income = lazyRoute(() => import("./pages/income"));
const Expenses = lazyRoute(() => import("./pages/expenses"));
const Ledger = lazyRoute(() => import("./pages/ledger"));
const Members = lazyRoute(() => import("./pages/members"));
const Dues = lazyRoute(() => import("./pages/dues"));
const Submissions = lazyRoute(() => import("./pages/submissions"));
const Budget = lazyRoute(() => import("./pages/budget"));
const Receipts = lazyRoute(() => import("./pages/receipts"));
const Reports = lazyRoute(() => import("./pages/reports"));
const RecycleBin = lazyRoute(() => import("./pages/recycle-bin"));
const AuditLog = lazyRoute(() => import("./pages/audit-log"));
const ErrorLog = lazyRoute(() => import("./pages/error-log"));
const DuesSettings = lazyRoute(() => import("./pages/dues-settings"));
const Notifications = lazyRoute(() => import("./pages/notifications"));
const Settings = lazyRoute(() => import("./pages/settings"));
const Verify = lazyRoute(() => import("./pages/verify"));
const NotFound = lazyRoute(() => import("./pages/NotFound.tsx"));

// Register the PWA service worker (offline support + installability).
//
// `updateViaCache: "none"` and the explicit update() call make an installed
// app (notably an Android home-screen PWA) fetch a fresh worker instead of
// staying pinned to a stale one. When a new worker takes control we reload
// once so the app runs current code rather than a cached old bundle.
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((registration) => {
        void registration.update();
        let reloading = false;
        navigator.serviceWorker.addEventListener("controllerchange", () => {
          if (reloading) return;
          reloading = true;
          window.location.reload();
        });
      })
      .catch((error) => {
        console.warn("[steward] service worker registration failed:", error);
      });
  });
}

// Simple loading fallback for route transitions
function RouteLoading() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background text-foreground">
      <div className="relative flex size-10 items-center justify-center">
        <span className="absolute inset-0 animate-ping rounded-full border border-brass/30" />
        <span className="size-2 rounded-full bg-brass" />
      </div>
      <span className="font-mono text-[10px] tracking-[0.2em] text-muted-foreground uppercase">
        opening ledger…
      </span>
    </div>
  );
}

/** Silent error boundary — if VlyToolbar crashes it renders nothing instead of
 *  crashing the whole app (e.g. hook errors in WebContainer environment). */
class ToolbarErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: Error) {
    console.warn("[VlyToolbar] Caught error, toolbar disabled:", err.message);
  }
  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

/**
 * Start downloading the two chunks the app opens on as soon as we know a
 * session exists, so their transfer overlaps the auth roundtrip instead of
 * queueing behind it. Signed-out visitors skip this entirely — they only need
 * the landing (or auth) chunk.
 */
function warmAuthenticatedChunks(): void {
  if (!hasStoredSession()) return;
  void import("./components/app-shell");
  void import("./pages/overview");
}

/** Removes the inline boot splash from index.html once React has painted. */
function BootSplash() {
  useEffect(() => {
    document.getElementById("boot-splash")?.remove();
  }, []);
  return null;
}

/**
 * Hard guard so runtime errors never leave the preview as a blank page.
 *
 * The card shows one of the rotating verses and nothing else: the reason and
 * stack go to the Error Log (audit trail) for an Administrator to recover.
 */
class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; notice: ErrorNotice | null }
> {
  state: { hasError: boolean; notice: ErrorNotice | null } = {
    hasError: false,
    notice: null,
  };
  static getDerivedStateFromError() {
    return { hasError: true, notice: errorNotice() };
  }
  componentDidCatch(err: Error) {
    logFailure("App crash", err);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-background text-foreground p-6">
          <div className="max-w-lg text-center">
            <p className="text-sm font-semibold">
              {this.state.notice?.title ?? errorNotice().title}
            </p>
            <p className="mt-2 text-xs text-muted-foreground break-words">
              {this.state.notice?.description ?? ""}
            </p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}





/**
 * True when this browser holds a Convex auth session. Read synchronously so a
 * returning visitor never sees the marketing page before the redirect.
 *
 * @convex-dev/auth namespaces its keys with the deployment URL, so the stored
 * entries look like `__convexAuthJWT_https://…convex.cloud` — matching the bare
 * key never hit and every launch painted the landing page first. Scan by
 * prefix instead.
 */
function hasStoredSession() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        (key.startsWith("__convexAuthJWT") ||
          key.startsWith("__convexAuthRefreshToken"))
      ) {
        return true;
      }
    }
    return false;
  } catch {
    // Storage unavailable — assume a session so we never flash the marketing
    // page at someone who is already signed in.
    return true;
  }
}

/** Signed-in users should land inside the app, not on the marketing page.
 *  Used for `/` (the PWA start URL) so opening the installed app goes straight
 *  into the ledger. */
function LandingRoute() {
  const { isAuthenticated } = useAuth();
  const [hasSession] = useState(hasStoredSession);

  // A stored session means this is a repeat launch: hand off to the app
  // immediately instead of holding a spinner here and redirecting only once
  // the auth roundtrip finishes. RequireAuth already owns the wait, so the
  // shell and its cached data mount while the token is being refreshed.
  if (isAuthenticated || hasSession) {
    // Show the loader for the frame before the redirect commits, so the launch
    // never flashes a blank page (or the marketing page) at a signed-in user.
    return (
      <>
        <RouteLoading />
        <Navigate to="/dashboard" replace />
      </>
    );
  }
  return <Landing />;
}

function RouteSyncer() {
  const location = useLocation();
  useEffect(() => {
    window.parent.postMessage(
      { type: "iframe-route-change", path: location.pathname },
      "*",
    );
  }, [location.pathname]);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.data?.type === "navigate") {
        if (event.data.direction === "back") window.history.back();
        if (event.data.direction === "forward") window.history.forward();
      }
    }
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  // The app rendered, so re-arm the one-shot stale-chunk reload for a future
  // deploy during this session.
  useEffect(() => {
    try {
      sessionStorage.removeItem(CHUNK_RETRY_KEY);
    } catch {
      /* storage unavailable */
    }
  }, []);

  return null;
}


warmAuthenticatedChunks();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {/* Outside the error boundary so a render crash can never leave the boot
        splash covering the error message. */}
    <BootSplash />
    <RootErrorBoundary>
      <ToolbarErrorBoundary>
        <Suspense fallback={null}>
          <VlyToolbar />
        </Suspense>
      </ToolbarErrorBoundary>
      <ConvexAuthProvider client={convex}>
        <BrowserRouter>
          <RouteSyncer />
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              <Route path="/" element={<LandingRoute />} />
              <Route
                path="/auth"
                element={<AuthPage redirectAfterAuth="/dashboard" />}
              />
              <Route
                path="/dashboard"
                element={
                  <RequireAuth>
                    <AppShell />
                  </RequireAuth>
                }
              >
                <Route index element={<Overview />} />
                <Route path="members" element={<Members />} />
                <Route path="dues" element={<Dues />} />
                <Route path="submissions" element={<Submissions />} />
                <Route path="income" element={<Income />} />
                <Route path="expenses" element={<Expenses />} />
                <Route path="ledger" element={<Ledger />} />
                <Route path="budget" element={<Budget />} />
                <Route path="receipts" element={<Receipts />} />
                <Route path="reports" element={<Reports />} />
                <Route path="recycle-bin" element={<RecycleBin />} />
                <Route path="audit-log" element={<AuditLog />} />
                <Route path="error-log" element={<ErrorLog />} />
                <Route path="notifications" element={<Notifications />} />
                <Route path="dues-settings" element={<DuesSettings />} />
                <Route path="settings" element={<Settings />} />
              </Route>
              <Route path="/verify/:code" element={<Verify />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
        <Toaster />
      </ConvexAuthProvider>
    </RootErrorBoundary>
  </StrictMode>,
);
