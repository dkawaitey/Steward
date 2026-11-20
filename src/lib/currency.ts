import { CURRENCY_CODE } from "./constants";

/** Convert a GHS decimal amount (e.g. 450.5) to minor units (pesewas). */
export function toMinor(amountGHS: number): number {
  return Math.round(amountGHS * 100);
}

/** Convert minor units (pesewas) to a GHS decimal amount. */
export function toMajor(amount: number): number {
  return amount / 100;
}

const numberFmt = new Intl.NumberFormat("en-GH", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Format minor units as "GHS 1,240.50" (with sign). */
export function fmtGHS(amount: number): string {
  const sign = amount < 0 ? "-" : "";
  return `${sign}${CURRENCY_CODE} ${numberFmt.format(Math.abs(amount) / 100)}`;
}

/** Format minor units with an explicit + / - prefix, for ledger entries. */
export function fmtSigned(amount: number): string {
  const sign = amount < 0 ? "-" : "+";
  return `${sign}${fmtGHS(Math.abs(amount))}`;
}

/** Compact form for chart axes, e.g. "GHS 1.2k". */
export function fmtCompact(amount: number): string {
  const major = Math.abs(amount) / 100;
  if (major >= 1000) {
    return `${CURRENCY_CODE} ${(major / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return `${CURRENCY_CODE} ${Math.round(major)}`;
}
