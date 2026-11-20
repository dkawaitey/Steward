import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

type Tone = "default" | "income" | "expense" | "warning";

const toneValue: Record<Tone, string> = {
  default: "text-foreground",
  income: "text-income",
  expense: "text-expense",
  warning: "text-warning",
};

const toneIcon: Record<Tone, string> = {
  default: "border-border/80 bg-secondary/60 text-muted-foreground",
  income: "border-income/25 bg-income/10 text-income",
  expense: "border-expense/25 bg-expense/10 text-expense",
  warning: "border-warning/25 bg-warning/10 text-warning",
};

const toneEdge: Record<Tone, string> = {
  default: "from-foreground/25",
  income: "from-income/70",
  expense: "from-expense/70",
  warning: "from-warning/70",
};

interface StatCardProps {
  label: string;
  value: string;
  hint?: string;
  tone?: Tone;
  icon?: LucideIcon;
}

export function StatCard({
  label,
  value,
  hint,
  tone = "default",
  icon: Icon,
}: StatCardProps) {
  return (
    <Card className="group glass-card relative overflow-hidden py-0 transition-[transform,box-shadow] duration-300 hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]">
      {/* Left edge wash that warms up on hover — the card's "ink". */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-y-0 left-0 w-px bg-gradient-to-b to-transparent opacity-60 transition-opacity duration-300 group-hover:opacity-100",
          toneEdge[tone],
        )}
      />
      <CardContent className="flex flex-col gap-2.5 p-4 sm:gap-3 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <p className="eyebrow pt-1">{label}</p>
          {Icon && (
            <div
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-lg border transition-transform duration-300 group-hover:scale-105",
                toneIcon[tone],
              )}
            >
              <Icon className="size-4" strokeWidth={1.75} />
            </div>
          )}
        </div>
        <p
          className={cn(
            "truncate font-mono text-[21px] leading-none font-semibold tracking-tight tabular-nums sm:text-[26px]",
            toneValue[tone],
          )}
        >
          {value}
        </p>
        {hint && (
          <p className="truncate text-xs leading-5 text-muted-foreground">
            {hint}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
