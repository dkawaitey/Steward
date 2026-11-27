import { Button } from "@/components/ui/button";
import {
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/components/ui/input-otp";

import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { useAuth } from "@/hooks/use-auth";
import { errorNoticeText, logFailure } from "@/lib/error-messages";
import {
  ArrowLeft,
  ArrowRight,
  BookOpenText,
  Loader2,
  Mail,
  ReceiptText,
  ShieldCheck,
} from "lucide-react";
import { Suspense, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";

interface AuthProps {
  redirectAfterAuth?: string;
}

function resolveRedirectAfterAuth(
  returnTo: string | null,
  fallback = "/dashboard",
) {
  if (returnTo?.startsWith("/") && !returnTo.startsWith("//")) {
    return returnTo;
  }
  return fallback;
}

const ASSURANCES = [
  { icon: BookOpenText, text: "One shared ledger for the whole ministry" },
  { icon: ReceiptText, text: "Every entry keeps its numbered receipt" },
  { icon: ShieldCheck, text: "Your position decides what you can see" },
];

function Auth({ redirectAfterAuth }: AuthProps = {}) {
  const { isLoading: authLoading, isAuthenticated, signIn } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirect = resolveRedirectAfterAuth(
    searchParams.get("returnTo"),
    redirectAfterAuth,
  );
  const [step, setStep] = useState<"signIn" | { email: string }>("signIn");
  const [otp, setOtp] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && isAuthenticated) {
      navigate(redirect);
    }
  }, [authLoading, isAuthenticated, navigate, redirect]);

  const handleEmailSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsLoading(true);
    setError(null);
    try {
      const formData = new FormData(event.currentTarget);
      await signIn("email-otp", formData);
      setStep({ email: formData.get("email") as string });
      setIsLoading(false);
    } catch (error) {
      logFailure("Sign-in: sending the verification code", error);
      setError(errorNoticeText());
      setIsLoading(false);
    }
  };

  const handleOtpSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsLoading(true);
    setError(null);
    try {
      const formData = new FormData(event.currentTarget);
      await signIn("email-otp", formData);

      navigate(redirect);
    } catch (error) {
      logFailure("Sign-in: verifying the code", error);

      // Guidance the user can act on — not the backend's reason.
      setError("The verification code you entered is incorrect.");
      setIsLoading(false);

      setOtp("");
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-background pt-[env(safe-area-inset-top)]">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="absolute -top-32 -left-24 size-[36rem] rounded-full bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--primary)_20%,transparent),transparent)] blur-2xl" />
        <div className="absolute -right-32 bottom-0 size-[30rem] rounded-full bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--brass)_18%,transparent),transparent)] blur-2xl" />
      </div>

      <div className="relative z-10 flex items-center justify-between px-5 py-5 sm:px-8">
        <Link
          to="/"
          className="group flex items-center gap-2.5 text-muted-foreground transition-colors hover:text-foreground"
        >
          <span className="flex size-9 items-center justify-center rounded-xl border border-brass/30 bg-card/70">
            <Logo width={22} height={22} />
          </span>
          <span className="font-display text-sm font-semibold tracking-[0.14em]">
            STEWARD
          </span>
        </Link>
        <ThemeToggle className="rounded-full" />
      </div>

      <div className="relative z-10 flex flex-1 items-center justify-center px-4 pb-10">
        <div className="grid w-full max-w-4xl overflow-hidden rounded-2xl border border-border bg-card/40 shadow-[var(--shadow-lift)] backdrop-blur-xl lg:grid-cols-[1.05fr_1fr]">
          {/* Brand panel */}
          <div className="relative hidden flex-col justify-between overflow-hidden bg-[linear-gradient(160deg,color-mix(in_srgb,var(--primary)_18%,transparent),transparent_55%)] p-9 lg:flex">
            <div className="engraved pointer-events-none absolute inset-0 opacity-40" />
            <div className="relative">
              <p className="eyebrow-brass">Gethsemane Youth Ministry</p>
              <h2 className="mt-4 text-[2rem] leading-[1.1] font-semibold tracking-tight text-balance">
                The books, kept
                <br />
                in the open.
              </h2>
              <p className="mt-4 max-w-xs text-sm leading-6 text-muted-foreground">
                Dues, submissions, receipts and reports — recorded once, seen by
                the officers responsible for them.
              </p>
            </div>

            <ul className="relative mt-10 space-y-3">
              {ASSURANCES.map((item) => (
                <li key={item.text} className="flex items-center gap-3">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-brass/25 bg-card/60">
                    <item.icon
                      className="size-3.5 text-brass"
                      strokeWidth={1.75}
                    />
                  </span>
                  <span className="text-[13px] text-muted-foreground">
                    {item.text}
                  </span>
                </li>
              ))}
            </ul>

            <p className="relative mt-10 font-mono text-[9px] tracking-[0.16em] text-muted-foreground/70 uppercase">
              Ledger · Dues · Receipts
            </p>
          </div>

          {/* Form panel */}
          <div className="bg-card/60 p-6 sm:p-9">
            <div>
              {step === "signIn" ? (
                <>
                  <CardHeader className="px-0">
                    <div className="mb-4 flex size-11 items-center justify-center rounded-xl border border-brass/25 bg-brass/10 lg:hidden">
                      <Mail className="size-5 text-brass" strokeWidth={1.6} />
                    </div>
                    <CardTitle className="text-2xl font-semibold tracking-tight">
                      Sign in to the ledger
                    </CardTitle>
                    <CardDescription className="mt-2 text-sm leading-6">
                      Enter your ministry email. We&apos;ll send a six-digit
                      code — no password to remember.
                    </CardDescription>
                  </CardHeader>
                  <form onSubmit={handleEmailSubmit}>
                    <CardContent className="px-0 pt-6">
                      <label htmlFor="email" className="eyebrow mb-2 block">
                        Email address
                      </label>
                      <div className="relative">
                        <Mail className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          id="email"
                          name="email"
                          placeholder="name@example.com"
                          type="email"
                          className="h-11 pl-9"
                          disabled={isLoading}
                          autoComplete="email"
                          required
                        />
                      </div>
                      {error && (
                        <p className="mt-3 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                          {error}
                        </p>
                      )}
                      <Button
                        type="submit"
                        className="mt-5 h-11 w-full"
                        disabled={isLoading}
                      >
                        {isLoading ? (
                          <>
                            <Loader2 className="mr-2 size-4 animate-spin" />
                            Sending code…
                          </>
                        ) : (
                          <>
                            Send sign-in code
                            <ArrowRight className="ml-1 size-4" />
                          </>
                        )}
                      </Button>
                      <p className="mt-4 text-center text-[11px] leading-5 text-muted-foreground">
                        New here? The same form creates your account. The first
                        account becomes the Administrator.
                      </p>
                    </CardContent>
                  </form>
                </>
              ) : (
                <>
                  <CardHeader className="px-0">
                    <button
                      type="button"
                      onClick={() => setStep("signIn")}
                      className="mb-5 inline-flex items-center gap-1.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <ArrowLeft className="size-3.5" />
                      Use a different email
                    </button>
                    <CardTitle className="text-2xl font-semibold tracking-tight">
                      Check your inbox
                    </CardTitle>
                    <CardDescription className="mt-2 text-sm leading-6">
                      We sent a six-digit code to{" "}
                      <span className="font-mono text-[13px] text-foreground">
                        {step.email}
                      </span>
                      .
                    </CardDescription>
                  </CardHeader>
                  <form onSubmit={handleOtpSubmit}>
                    <CardContent className="px-0 pt-6">
                      <input type="hidden" name="email" value={step.email} />
                      <input type="hidden" name="code" value={otp} />

                      <div className="flex justify-center py-1">
                        <InputOTP
                          value={otp}
                          onChange={setOtp}
                          maxLength={6}
                          disabled={isLoading}
                          onKeyDown={(e) => {
                            if (
                              e.key === "Enter" &&
                              otp.length === 6 &&
                              !isLoading
                            ) {
                              const form = (e.target as HTMLElement).closest(
                                "form",
                              );
                              if (form) {
                                form.requestSubmit();
                              }
                            }
                          }}
                        >
                          <InputOTPGroup>
                            {Array.from({ length: 6 }).map((_, index) => (
                              <InputOTPSlot key={index} index={index} />
                            ))}
                          </InputOTPGroup>
                        </InputOTP>
                      </div>
                      {error && (
                        <p className="mt-3 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-center text-xs text-destructive">
                          {error}
                        </p>
                      )}
                      <Button
                        type="submit"
                        className="mt-5 h-11 w-full"
                        disabled={isLoading || otp.length !== 6}
                      >
                        {isLoading ? (
                          <>
                            <Loader2 className="mr-2 size-4 animate-spin" />
                            Verifying…
                          </>
                        ) : (
                          <>
                            Verify and enter
                            <ArrowRight className="ml-1 size-4" />
                          </>
                        )}
                      </Button>
                      <p className="mt-4 text-center text-[11px] text-muted-foreground">
                        Didn&apos;t receive a code?{" "}
                        <button
                          type="button"
                          onClick={() => setStep("signIn")}
                          className="font-medium text-primary underline-offset-4 hover:underline"
                        >
                          Send another
                        </button>
                      </p>
                    </CardContent>
                  </form>
                </>
              )}
            </div>

            <div className="mt-8 flex items-center justify-between border-t border-border/70 pt-5">
              <p className="font-mono text-[9px] tracking-[0.14em] text-muted-foreground/70 uppercase">
                Secured sign-in
              </p>
              <a
                href="https://freebuff.com"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[9px] tracking-[0.14em] text-muted-foreground/70 uppercase transition-colors hover:text-primary"
              >
                freebuff.com
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AuthPage(props: AuthProps) {
  return (
    <Suspense>
      <Auth {...props} />
    </Suspense>
  );
}
