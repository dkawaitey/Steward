import { useEffect } from "react";
import { useQuery } from "convex/react";

import { api } from "@/convex/_generated/api";
import { usePermissions } from "@/hooks/use-permissions";
import {
  DEFAULT_SETTINGS,
  setCollectionCache,
  setFirstAdminCache,
  setMembersCache,
  setSettingsCache,
  setTransactionsCache,
  type AppSettings,
  type Member,
  type Transaction,
} from "@/lib/db";
import { migrateLegacyData } from "@/lib/legacy-local";

/**
 * Hydrates the in-memory stores from Convex and keeps them in sync across
 * every device. Rendered inside the authenticated shell; each useQuery is a
 * realtime subscription, so a record saved on any device appears here
 * automatically. Also runs the one-time migration of the old IndexedDB data.
 *
 * Cost control: the role is derived from member records, so `members` and
 * `firstAdmin` are always subscribed — every other collection only subscribes
 * once the role is known and the role may actually read it (see READ_MODULES
 * in src/convex/authz.ts, which enforces the same rule server-side). A Class
 * Leader or Member therefore never pays for the ledger, budget, receipts or
 * audit feeds. `"skip"` keeps hook order stable while unsubscribed.
 *
 * Renders nothing — it only pushes data into the pub/sub stores that the
 * hooks (useTransactions, useMembers, useCollection, …) read from.
 */
export function DataBridge() {
  const perms = usePermissions();
  const canViewTreasury = perms.canView("treasury");
  const canViewDues = perms.canView("dues");
  const canViewSubmissions = perms.canView("submissions");
  const canViewBudget = perms.canView("budget");
  const canViewReceipts = perms.canView("receipts");
  const canViewAudit = perms.canView("audit-log");

  const transactions = useQuery(
    api.data.list,
    canViewTreasury ? { collection: "transactions" } : "skip",
  );
  const members = useQuery(api.data.list, { collection: "members" });
  const dues = useQuery(
    api.data.list,
    canViewDues ? { collection: "dues" } : "skip",
  );
  const submissions = useQuery(
    api.data.list,
    canViewSubmissions ? { collection: "submissions" } : "skip",
  );
  const budgets = useQuery(
    api.data.list,
    canViewBudget ? { collection: "budgets" } : "skip",
  );
  const receipts = useQuery(
    api.data.list,
    canViewReceipts ? { collection: "receipts" } : "skip",
  );
  const audit = useQuery(
    api.data.list,
    canViewAudit ? { collection: "audit" } : "skip",
  );
  // Dues amounts/payment instructions are needed wherever dues are shown.
  const settings = useQuery(
    api.data.getSettings,
    canViewDues ? {} : "skip",
  );
  const firstAdmin = useQuery(api.users.getFirstAdmin);

  useEffect(() => {
    if (transactions !== undefined) {
      setTransactionsCache(transactions as Transaction[]);
    }
  }, [transactions]);

  useEffect(() => {
    if (members !== undefined) {
      setMembersCache(members as Member[]);
    }
  }, [members]);

  useEffect(() => {
    if (dues !== undefined) setCollectionCache("dues", dues);
  }, [dues]);

  useEffect(() => {
    if (submissions !== undefined) setCollectionCache("submissions", submissions);
  }, [submissions]);

  useEffect(() => {
    if (budgets !== undefined) setCollectionCache("budgets", budgets);
  }, [budgets]);

  useEffect(() => {
    if (receipts !== undefined) setCollectionCache("receipts", receipts);
  }, [receipts]);

  useEffect(() => {
    if (audit !== undefined) setCollectionCache("audit", audit);
  }, [audit]);

  useEffect(() => {
    if (settings !== undefined) {
      setSettingsCache(
        (settings as AppSettings | null) ?? DEFAULT_SETTINGS,
      );
    }
  }, [settings]);

  useEffect(() => {
    if (firstAdmin !== undefined) {
      setFirstAdminCache(
        firstAdmin
          ? {
              email: firstAdmin.email,
              name: firstAdmin.name ?? null,
              claimedAt: firstAdmin.claimedAt,
            }
          : null,
      );
    }
  }, [firstAdmin]);

  // One-time push of any data still sitting in the old IndexedDB database.
  // Only the Administrator can write the ledger, so only their device needs to
  // run it — this keeps the migration off every other device's startup path.
  useEffect(() => {
    if (!perms.isAdmin) return;
    void migrateLegacyData();
  }, [perms.isAdmin]);

  return null;
}
