import type { SystemRole } from "@/lib/roles";

/**
 * True for a signed-in account with no resolved role — the only state that
 * shows the welcome screen. Every real role, the Administrator included,
 * keeps the app.
 */
export function showsNoAccessScreen(role: SystemRole): boolean {
  return role === "none";
}

/**
 * Shown to a signed-in account that is not yet linked to a member record.
 *
 * Deliberately spare: the account is known, so this is not a sign-in screen —
 * it is a welcome that holds the door until an Administrator links the account.
 * No account details, navigation or actions, so the same screen fits every
 * device size.
 */
export function NoAccessScreen() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-6 py-16 text-foreground">
      <div className="w-full max-w-lg text-center">
        <h1 className="font-display text-4xl leading-none font-semibold tracking-tight text-balance sm:text-5xl">
          No Access
        </h1>

        <div aria-hidden className="mx-auto mt-8 h-px w-12 bg-brass/60" />

        <blockquote className="mt-8">
          <p className="font-display text-lg leading-8 text-balance italic sm:text-xl sm:leading-9">
            “For we are labourers together with God.”
          </p>
          <cite className="mt-3 block font-mono text-[10px] tracking-[0.18em] text-brass not-italic sm:text-xs">
            1 Corinthians 3:9 (KJV)
          </cite>
        </blockquote>

        <div className="mt-12 sm:mt-14">
          <p className="font-display text-xl font-semibold tracking-tight sm:text-2xl">
            You are welcome here.
          </p>
          <p className="mx-auto mt-3 max-w-md text-sm leading-7 text-muted-foreground sm:text-base">
            We look forward to having you serve and grow with us. Your access
            will be available once you are linked to the ministry.
          </p>
        </div>
      </div>
    </div>
  );
}
