import { zodResolver } from "@hookform/resolvers/zod";
import { AlertTriangle, Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { toastFailure } from "@/lib/error-messages";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/hooks/use-permissions";
import { useSettings } from "@/hooks/use-settings";
import { toMinor, fmtGHS } from "@/lib/currency";
import {
  createTransaction,
  updateTransaction,
  type Transaction,
  type TransactionType,
} from "@/lib/db";

const formSchema = z.object({
  amount: z
    .string()
    .min(1, "Enter an amount")
    .refine(
      (value) => {
        const num = Number(value);
        return !Number.isNaN(num) && num > 0;
      },
      "Amount must be greater than 0",
    )
    .refine(
      (value) => Number(value) <= 100_000_000,
      "Amount is too large",
    ),
  date: z.string().min(1, "Date is required"),
  category: z.string().min(1, "Select a category"),
  counterparty: z.string().trim().min(1, "Required"),
  recordedBy: z.string().trim().min(1, "Required"),
  issuedBy: z.string().trim(),
  notes: z.string().trim(),
});

type FormValues = z.infer<typeof formSchema>;

interface TransactionFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  type: TransactionType;
  transaction?: Transaction | null;
  active: Transaction[];
  /** Pre-fill “recorded by” with the signed-in staff member. */
  defaultRecordedBy?: string;
}

function todayISO(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

const DEFAULT_VALUES: FormValues = {
  amount: "",
  date: todayISO(),
  category: "",
  counterparty: "",
  recordedBy: "",
  issuedBy: "",
  notes: "",
};

export function TransactionForm({
  open,
  onOpenChange,
  type,
  transaction,
  active,
  defaultRecordedBy = "",
}: TransactionFormProps) {
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: DEFAULT_VALUES,
  });
  const [submitting, setSubmitting] = useState(false);
  const settings = useSettings();
  const perms = usePermissions();

  // Reset the form whenever the dialog opens (fresh or edit values).
  useEffect(() => {
    if (!open) return;
    if (transaction) {
      form.reset({
        amount: String(transaction.amount / 100),
        date: transaction.date,
        category: transaction.category,
        counterparty: transaction.counterparty,
        recordedBy: transaction.recordedBy,
        issuedBy: "",
        notes: transaction.notes,
      });
    } else {
      form.reset({
        ...DEFAULT_VALUES,
        recordedBy: defaultRecordedBy,
        issuedBy: defaultRecordedBy,
      });
    }
  }, [open, transaction, form, defaultRecordedBy]);

  const categories =
    type === "income" ? settings.incomeCategories : settings.expenseCategories;

  const watched = form.watch();
  const duplicate = useMemo(() => {
    if (!watched.category || !watched.amount || !watched.date) return null;
    const amountMinor = toMinor(Number(watched.amount));
    return (
      active.find(
        (t) =>
          t.id !== transaction?.id &&
          t.type === type &&
          t.category === watched.category &&
          t.amount === amountMinor &&
          t.date === watched.date,
      ) ?? null
    );
  }, [watched, active, transaction, type]);

  const isIncome = type === "income";

  const onSubmit = async (values: FormValues) => {
    setSubmitting(true);
    try {
      const input = {
        category: values.category,
        amount: toMinor(Number(values.amount)),
        date: values.date,
        counterparty: values.counterparty.trim(),
        recordedBy: values.recordedBy.trim(),
        notes: values.notes.trim(),
      };
      const issuedBy =
        values.issuedBy.trim() ||
        values.recordedBy.trim() ||
        perms.identityFullName;
      if (transaction) {
        await updateTransaction(transaction.id, input);
        toast.success("Record updated", {
          description: `${transaction.reference} saved to the shared ledger.`,
        });
      } else {
        const created = await createTransaction(
          { type, ...input },
          {
            actor: {
              name: perms.identityName,
              fullName: input.recordedBy || perms.identityFullName,
              email: perms.identityEmail,
              memberId: perms.linkedMember?.id ?? null,
            },
            issuedBy,
          },
        );
        toast.success(
          `${isIncome ? "Income" : "Expense"} recorded`,
          {
            description: `${created.reference} · ${fmtGHS(
              created.amount,
            )} saved to the shared ledger.`,
          },
        );
      }
      onOpenChange(false);
    } catch (error) {
      toastFailure(error, "Saving a transaction");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-mono text-base uppercase tracking-wide">
            {isIncome ? "▸ Record Income" : "▸ Record Expense"}
            {transaction ? " · Edit" : ""}
          </DialogTitle>
          <DialogDescription>
            {isIncome
              ? "Money received by the ministry — donations, offerings, fundraising, contributions. Member dues are not recorded here."
              : "Money spent by the ministry — record the vendor and who paid."}
          </DialogDescription>
        </DialogHeader>

        {transaction && (
          <div className="flex items-center gap-2 rounded-md border border-border bg-muted/50 px-3 py-2">
            <span className="font-mono text-xs text-muted-foreground">
              editing {transaction.reference}
            </span>
            <span className="font-mono text-xs font-medium tabular-nums">
              {fmtGHS(transaction.amount)}
            </span>
          </div>
        )}

        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="space-y-4"
            noValidate
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="date"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Date
                    </FormLabel>
                    <FormControl>
                      <Input
                        type="date"
                        {...field}
                        className="font-mono"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="amount"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Amount (GHS)
                    </FormLabel>
                    <FormControl>
                      <div className="relative">
                        <Input
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min="0"
                          placeholder="0.00"
                          {...field}
                          className="pr-12 font-mono tabular-nums"
                        />
                        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[10px] uppercase text-muted-foreground">
                          GHS
                        </span>
                      </div>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="category"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Category
                  </FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select a category" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {categories.map((category) => (
                        <SelectItem key={category} value={category}>
                          {category}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="counterparty"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      {isIncome ? "Source / Donor" : "Vendor"}
                    </FormLabel>
                    <FormControl>
                      <Input
                        placeholder={
                          isIncome ? "e.g. Mrs. Asante" : "e.g. Kumasi Printers"
                        }
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="recordedBy"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      {isIncome ? "Received by" : "Paid by"}
                    </FormLabel>
                    <FormControl>
                      <Input
                        placeholder="e.g. E. Mensah"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="issuedBy"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Issued by
                  </FormLabel>
                  <FormControl>
                    <Input
                      placeholder="Who issues the receipt — defaults to the person above"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="notes"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Notes
                  </FormLabel>
                  <FormControl>
                    <Textarea
                      placeholder="Optional context — purpose, event, reference…"
                      rows={2}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {duplicate && (
              <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  Possible duplicate: an identical entry (
                  {fmtGHS(duplicate.amount)} · {duplicate.category}) was already
                  recorded on this date as {duplicate.reference}.
                </span>
              </div>
            )}

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting && (
                  <Loader2 className="mr-2 size-4 animate-spin" />
                )}
                {transaction ? "Save changes" : isIncome ? "Record income" : "Record expense"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
