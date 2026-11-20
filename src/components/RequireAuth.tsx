import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { useConvexAuth } from "convex/react";
import { Navigate, useLocation } from "react-router";

export function RequireAuth({ children }: { children: ReactNode }) {
  // Gate on the session alone. The signed-in user document is a second
  // roundtrip; waiting for it here would keep a returning visitor on a
  // full-screen spinner even though the shell can already paint from its
  // cached snapshots. AppShell holds only the page body until it lands.
  const { isLoading, isAuthenticated } = useConvexAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </main>
    );
  }

  if (!isAuthenticated) {
    const returnTo = `${location.pathname}${location.search}`;
    return (
      <Navigate
        to={`/auth?returnTo=${encodeURIComponent(returnTo)}`}
        replace
      />
    );
  }

  return children;
}
