import { ArrowLeft, Compass } from "lucide-react";
import { Link } from "react-router";

import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="animate-rise relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-background px-6 pt-[env(safe-area-inset-top)] text-center">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="absolute top-1/4 left-1/2 size-[34rem] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--primary)_16%,transparent),transparent)] blur-2xl" />
      </div>

      <div className="relative flex flex-col items-center">
        <div className="flex size-12 items-center justify-center rounded-xl border border-brass/30 bg-card/70">
          <Logo width={26} height={26} />
        </div>

        <p className="mt-8 font-mono text-[10px] tracking-[0.22em] text-brass uppercase">
          Page not found
        </p>

        <h1 className="mt-4 text-6xl font-semibold tracking-tight">404</h1>

        <p className="mt-4 max-w-sm text-sm leading-6 text-muted-foreground">
          This page isn&apos;t part of the ledger. It may have been moved, or
          the link was mistyped.
        </p>

        <Button asChild className="mt-8 h-10 rounded-full px-6">
          <Link to="/dashboard">
            <ArrowLeft className="mr-2 size-4" />
            Back to the ledger
          </Link>
        </Button>

        <div className="mt-10 flex items-center gap-2 font-mono text-[9px] tracking-[0.16em] text-muted-foreground/60 uppercase">
          <Compass className="size-3" />
          Steward · Gethsemane Youth Ministry
        </div>
      </div>
    </div>
  );
}
