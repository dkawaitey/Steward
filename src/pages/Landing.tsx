import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  BookOpenText,
  CheckCircle2,
  Landmark,
  ReceiptText,
  Scale,
  ShieldCheck,
  Sparkles,
  Users,
  WalletCards,
} from "lucide-react";
import { Link } from "react-router";

import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

const FEATURES = [
  {
    icon: BookOpenText,
    title: "One shared ledger",
    body: "Income and expenses land in a single record every officer sees — no parallel spreadsheets, no month-end reconciliation.",
  },
  {
    icon: WalletCards,
    title: "Dues by class",
    body: "Set the monthly amount once. Steward works out who is expected, who has paid, and who is still owing.",
  },
  {
    icon: Scale,
    title: "Class submissions",
    body: "Class Leaders submit their collection; the Treasurer confirms or returns it. Every decision is recorded.",
  },
  {
    icon: ReceiptText,
    title: "Receipts, automatically",
    body: "Each entry mints its own numbered receipt, ready to print or hand over.",
  },
  {
    icon: ShieldCheck,
    title: "Roles that hold",
    body: "Administrator, Finance Head, Treasurer, Class Leader, Member — each sees exactly their part of the books.",
  },
  {
    icon: BadgeCheck,
    title: "A trail you can trace",
    body: "Every edit, deletion and restore is written to an audit log and can be undone from the recycle bin.",
  },
];

const FLOW = [
  {
    step: "01",
    title: "Record",
    body: "Class Leaders mark the month's dues and send the collection forward.",
  },
  {
    step: "02",
    title: "Confirm",
    body: "The Treasurer reviews each submission against the class ledger.",
  },
  {
    step: "03",
    title: "Report",
    body: "Receipts, statements and class performance are generated for the ministry.",
  },
];

const ROLES = [
  "Administrator",
  "Finance Head",
  "Treasurer",
  "Auditor",
  "Class Leader",
  "Member",
];

function MockLedger() {
  return (
    <div className="relative">
      {/* soft brass halo behind the panel */}
      <div
        aria-hidden
        className="pointer-events-none absolute -inset-6 rounded-[2rem] bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--brass)_18%,transparent),transparent)] blur-2xl"
      />
      <div className="glass-card engraved relative overflow-hidden rounded-2xl p-0 shadow-[var(--shadow-lift)]">
        <div className="flex items-center justify-between border-b border-border/60 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg border border-brass/25 bg-card/70">
              <Landmark className="size-4 text-brass" strokeWidth={1.75} />
            </div>
            <div>
              <p className="eyebrow">Ministry account</p>
              <p className="mt-1 text-xs font-medium">Gethsemane Youth</p>
            </div>
          </div>
          <span className="rounded-full border border-income/25 bg-income/10 px-2 py-0.5 font-mono text-[9px] tracking-[0.14em] text-income uppercase">
            balanced
          </span>
        </div>

        <div className="px-5 py-5">
          <p className="eyebrow">Current balance</p>
          <p className="mt-2 font-mono text-[2rem] leading-none font-semibold tracking-tight tabular-nums">
            GHS 24,850<span className="text-muted-foreground">.00</span>
          </p>

          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-border/60 bg-card/50 px-3 py-2.5">
              <p className="flex items-center gap-1.5 font-mono text-[9px] tracking-[0.12em] text-muted-foreground uppercase">
                <span className="size-1.5 rounded-full bg-income" /> in
              </p>
              <p className="mt-1.5 font-mono text-sm font-medium tabular-nums text-income">
                + 9,420
              </p>
            </div>
            <div className="rounded-lg border border-border/60 bg-card/50 px-3 py-2.5">
              <p className="flex items-center gap-1.5 font-mono text-[9px] tracking-[0.12em] text-muted-foreground uppercase">
                <span className="size-1.5 rounded-full bg-expense" /> out
              </p>
              <p className="mt-1.5 font-mono text-sm font-medium tabular-nums text-expense">
                − 5,180
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-3">
            {[
              { name: "Millison", pct: 92, tone: "bg-income" },
              { name: "Reuben", pct: 74, tone: "bg-warning" },
              { name: "Romina", pct: 58, tone: "bg-expense" },
              { name: "Jacob", pct: 88, tone: "bg-income" },
            ].map((row) => (
              <div key={row.name}>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-medium">{row.name}</span>
                  <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                    {row.pct}%
                  </span>
                </div>
                <div className="h-1 overflow-hidden rounded-full bg-secondary">
                  <div
                    className={`h-full rounded-full ${row.tone}`}
                    style={{ width: `${row.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-border/60 bg-secondary/25 px-5 py-3">
          <span className="font-mono text-[9px] tracking-[0.12em] text-muted-foreground uppercase">
            receipt · gym-0142
          </span>
          <span className="flex items-center gap-1 font-mono text-[9px] text-primary uppercase">
            <CheckCircle2 className="size-3" /> verified
          </span>
        </div>
      </div>

      {/* floating receipt chip */}
      <div
        className="glass-card animate-rise absolute -bottom-6 -left-4 hidden items-center gap-3 rounded-xl p-3 pr-4 sm:flex"
        style={{ animationDelay: "320ms" }}
      >
        <div className="flex size-8 items-center justify-center rounded-lg border border-brass/30 bg-brass/10">
          <ReceiptText className="size-4 text-brass" strokeWidth={1.75} />
        </div>
        <div>
          <p className="text-[11px] font-medium">Dues confirmed</p>
          <p className="font-mono text-[10px] text-muted-foreground">
            Reuben · 14 members
          </p>
        </div>
      </div>
    </div>
  );
}

export default function Landing() {
  return (
    <div className="relative min-h-screen overflow-x-hidden bg-background pt-[env(safe-area-inset-top)]">
      {/* ambient washes */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="absolute -top-40 left-1/2 size-[46rem] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--primary)_22%,transparent),transparent)] blur-2xl" />
        <div className="absolute top-64 -right-40 size-[34rem] rounded-full bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--brass)_20%,transparent),transparent)] blur-2xl" />
      </div>

      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl border border-brass/30 bg-card/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.5)]">
            <Logo width={26} height={26} />
          </div>
          <div>
            <p className="font-display text-[15px] leading-none font-semibold tracking-[0.14em]">
              STEWARD
            </p>
            <p className="mt-1 font-mono text-[9px] tracking-[0.2em] text-brass">
              GYM · FINANCE
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="#how-it-works"
            className="hidden text-xs font-medium text-muted-foreground transition-colors hover:text-foreground sm:block"
          >
            How it works
          </a>
          <ThemeToggle className="rounded-full" />
          <Button
            asChild
            variant="outline"
            size="sm"
            className="rounded-full px-4"
          >
            <Link to="/auth">Sign in</Link>
          </Button>
        </div>
      </header>

      <main className="relative z-10">
        {/* ── Hero ── */}
        <section className="mx-auto grid w-full max-w-6xl items-center gap-14 px-5 pt-10 pb-16 sm:px-8 lg:grid-cols-[1.05fr_0.95fr] lg:gap-10 lg:pt-16 lg:pb-24">
          <div className="max-w-xl">
            <div className="animate-rise inline-flex items-center gap-2 rounded-full border border-brass/30 bg-card/60 py-1 pr-3 pl-1.5">
              <span className="flex size-5 items-center justify-center rounded-full bg-brass/15">
                <Sparkles className="size-3 text-brass" />
              </span>
              <span className="font-mono text-[9px] tracking-[0.16em] text-muted-foreground uppercase">
                Gethsemane Youth Ministry · Finance
              </span>
            </div>

            <h1
              className="animate-rise mt-6 text-[2.6rem] leading-[1.05] font-semibold tracking-tight text-balance sm:text-6xl"
              style={{ animationDelay: "60ms" }}
            >
              Every cedi,
              <br />
              <span className="relative inline-block">
                <span className="text-shine">accounted for</span>
                <span className="absolute -bottom-1 left-0 h-[3px] w-full rounded-full bg-gradient-to-r from-brass via-brass/60 to-transparent" />
              </span>
              <span className="text-muted-foreground">.</span>
            </h1>

            <p
              className="animate-rise mt-6 max-w-lg text-[15px] leading-7 text-muted-foreground"
              style={{ animationDelay: "120ms" }}
            >
              Steward is the ministry&apos;s shared ledger — dues by class,
              confirmed submissions, numbered receipts and honest reports, kept
              in one place by the people entrusted with them.
            </p>

            <div
              className="animate-rise mt-9 flex flex-wrap items-center gap-3"
              style={{ animationDelay: "180ms" }}
            >
              <Button asChild size="lg" className="h-11 rounded-full px-6">
                <Link to="/auth">
                  Open the ledger
                  <ArrowRight className="ml-1 size-4" />
                </Link>
              </Button>
              <Button
                asChild
                variant="outline"
                size="lg"
                className="h-11 rounded-full px-6"
              >
                <a href="#how-it-works">
                  See how it works
                  <ArrowUpRight className="ml-1 size-4" />
                </a>
              </Button>
            </div>

            <ul
              className="animate-rise mt-9 flex flex-wrap items-center gap-x-5 gap-y-2"
              style={{ animationDelay: "240ms" }}
            >
              {["Role-based access", "Works offline", "Full audit trail"].map(
                (item) => (
                  <li
                    key={item}
                    className="flex items-center gap-1.5 font-mono text-[10px] tracking-[0.12em] text-muted-foreground uppercase"
                  >
                    <CheckCircle2 className="size-3 text-primary" />
                    {item}
                  </li>
                ),
              )}
            </ul>
          </div>

          <div
            className="animate-rise mx-auto w-full max-w-md lg:max-w-none"
            style={{ animationDelay: "160ms" }}
          >
            <MockLedger />
          </div>
        </section>

        {/* ── Principles band ── */}
        <section className="border-y border-border/70 bg-card/40">
          <div className="mx-auto grid w-full max-w-6xl gap-px px-5 sm:grid-cols-2 sm:px-8 lg:grid-cols-4">
            {[
              { k: "One", v: "ledger for the whole ministry" },
              { k: "Every", v: "entry mints a receipt" },
              { k: "Each", v: "class settles its own dues" },
              { k: "Nothing", v: "changes without a trace" },
            ].map((item, i) => (
              <div
                key={item.k}
                className={`flex items-baseline gap-2 py-6 ${i > 0 ? "lg:border-l lg:border-border/60 lg:pl-6" : ""}`}
              >
                <span className="font-display text-sm font-semibold text-brass">
                  {item.k}
                </span>
                <span className="text-sm text-muted-foreground">{item.v}</span>
              </div>
            ))}
          </div>
        </section>

        {/* ── Features ── */}
        <section
          id="features"
          className="mx-auto w-full max-w-6xl px-5 py-20 sm:px-8"
        >
          <div className="max-w-2xl">
            <p className="eyebrow">What&apos;s inside</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
              Built for the way a ministry actually keeps books.
            </h2>
            <p className="mt-4 text-[15px] leading-7 text-muted-foreground">
              Not a generic accounting package — every screen maps to a job
              someone in the ministry already does.
            </p>
          </div>

          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature, i) => (
              <div
                key={feature.title}
                className="glass-card animate-rise group rounded-xl p-6"
                style={{ animationDelay: `${(i % 3) * 60}ms` }}
              >
                <div className="flex size-10 items-center justify-center rounded-xl border border-brass/25 bg-brass/10 text-brass transition-colors group-hover:bg-brass/15">
                  <feature.icon className="size-[18px]" strokeWidth={1.6} />
                </div>
                <h3 className="mt-5 text-base font-semibold tracking-tight">
                  {feature.title}
                </h3>
                <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
                  {feature.body}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* ── Flow ── */}
        <section
          id="how-it-works"
          className="relative border-y border-border/70 bg-secondary/25"
        >
          <div className="mx-auto w-full max-w-6xl px-5 py-20 sm:px-8">
            <div className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
              <div>
                <p className="eyebrow">The monthly rhythm</p>
                <h2 className="mt-3 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
                  From the class to the treasurer,
                  <span className="text-brass"> in three moves.</span>
                </h2>
                <p className="mt-4 max-w-md text-[15px] leading-7 text-muted-foreground">
                  Nothing is entered twice. When a class submits, the record is
                  already there — the Treasurer only confirms it.
                </p>
                <div className="mt-8 flex flex-wrap gap-2">
                  {ROLES.map((role) => (
                    <span
                      key={role}
                      className="rounded-full border border-border/70 bg-card/60 px-3 py-1 font-mono text-[9px] tracking-[0.12em] text-muted-foreground uppercase"
                    >
                      {role}
                    </span>
                  ))}
                </div>
              </div>

              <ol className="relative space-y-3">
                {FLOW.map((step, i) => (
                  <li
                    key={step.step}
                    className="glass-card flex items-start gap-4 rounded-xl p-5"
                  >
                    <span className="font-mono text-[11px] font-medium text-brass">
                      {step.step}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-semibold tracking-tight">
                        {step.title}
                      </h3>
                      <p className="mt-1 text-[13px] leading-6 text-muted-foreground">
                        {step.body}
                      </p>
                    </div>
                    {i === FLOW.length - 1 && (
                      <ReceiptText className="size-4 shrink-0 text-brass/70" />
                    )}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* ── Closing CTA ── */}
        <section className="mx-auto w-full max-w-6xl px-5 py-20 sm:px-8">
          <div className="glass-card relative overflow-hidden rounded-2xl px-6 py-14 text-center sm:px-12">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--brass)_14%,transparent),transparent)]"
            />
            <div className="relative">
              <div className="mx-auto flex size-12 items-center justify-center rounded-2xl border border-brass/30 bg-card/70">
                <Users className="size-5 text-brass" strokeWidth={1.6} />
              </div>
              <h2 className="mx-auto mt-6 max-w-xl text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
                Faithful with the little things.
              </h2>
              <p className="mx-auto mt-4 max-w-md text-[15px] leading-7 text-muted-foreground">
                Sign in with your ministry email. Your position decides what you
                see — the books stay open to the people responsible for them.
              </p>
              <Button asChild size="lg" className="mt-8 h-11 rounded-full px-7">
                <Link to="/auth">
                  Continue to sign in
                  <ArrowRight className="ml-1 size-4" />
                </Link>
              </Button>
            </div>
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-border/70">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-4 px-5 py-8 sm:flex-row sm:px-8">
          <div className="flex items-center gap-2.5">
            <Logo width={20} height={20} />
            <span className="font-mono text-[9px] tracking-[0.16em] text-muted-foreground uppercase">
              Steward · Gethsemane Youth Ministry
            </span>
          </div>
          <p className="font-mono text-[9px] tracking-[0.14em] text-muted-foreground/70 uppercase">
            Ledger · Dues · Submissions · Receipts
          </p>
        </div>
      </footer>
    </div>
  );
}
