import { useSyncExternalStore } from "react";
import {
  activeTransactions,
  getLoadedSnapshot,
  getTransactionsSnapshot,
  subscribeTransactions,
  type Transaction,
} from "@/lib/db";

export function useTransactions(): readonly Transaction[] {
  return useSyncExternalStore(
    subscribeTransactions,
    getTransactionsSnapshot,
    getTransactionsSnapshot,
  );
}

export function useTransactionsLoaded(): boolean {
  return useSyncExternalStore(
    subscribeTransactions,
    getLoadedSnapshot,
    getLoadedSnapshot,
  );
}

export function useActiveTransactions(): Transaction[] {
  const transactions = useTransactions();
  return activeTransactions(transactions);
}
