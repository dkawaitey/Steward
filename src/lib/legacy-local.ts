/**
 * One-time migration from the old IndexedDB store to the synced Convex store.
 *
 * Steward previously saved everything locally (IndexedDB, offline-first).
 * Data now lives in Convex so every device sees the same ledger. The first
 * time an authenticated device loads, this module reads whatever is still in
 * the old IndexedDB database and pushes it up (records, settings, receipt
 * attachments, and the sequence counters). It only runs once per deployment
 * (guarded by a localStorage flag) and skips entirely when Convex already has
 * data (e.g. another device migrated first).
 */

import { api } from "@/convex/_generated/api";
import { convex } from "./convex-client";
import { logFailure } from "./error-messages";
import type {
  AppSettings,
  AuditEntry,
  Budget,
  DuesPayment,
  Member,
  Receipt,
  Submission,
  Transaction,
} from "./db";

const LEGACY_DB_NAME = "steward-finance";
const LEGACY_DB_VERSION = 4;
const MIGRATION_FLAG = "steward-migrated-v1";

const LEGACY_STORES = [
  "transactions",
  "meta",
  "members",
  "dues",
  "submissions",
  "budgets",
  "receipts",
  "auditLog",
] as const;

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB error"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction error"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

interface LegacySnapshot {
  transactions: Transaction[];
  members: Member[];
  dues: DuesPayment[];
  submissions: Submission[];
  budgets: Budget[];
  receipts: Receipt[];
  audit: AuditEntry[];
  settings: AppSettings | null;
  firstAdmin: { email: string; name: string | null; claimedAt: number } | null;
}

async function openLegacyDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    return await new Promise((resolve) => {
      const request = indexedDB.open(LEGACY_DB_NAME, LEGACY_DB_VERSION);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function readStore<T>(db: IDBDatabase, store: string): Promise<T[]> {
  try {
    const tx = db.transaction(store, "readonly");
    const rows = await requestToPromise(
      tx.objectStore(store).getAll() as IDBRequest<T[]>,
    );
    await txDone(tx);
    return rows;
  } catch {
    return [];
  }
}

async function readMeta(db: IDBDatabase, key: string): Promise<unknown | null> {
  try {
    const tx = db.transaction("meta", "readonly");
    const row = await requestToPromise(
      tx.objectStore("meta").get(key) as IDBRequest<
        { key: string; value: unknown } | undefined
      >,
    );
    await txDone(tx);
    return row?.value ?? null;
  } catch {
    return null;
  }
}

async function readLegacySnapshot(): Promise<LegacySnapshot | null> {
  const db = await openLegacyDB();
  if (!db) return null;
  try {
    const [transactions, members, dues, submissions, budgets, receipts, audit] =
      await Promise.all([
        readStore<Transaction>(db, "transactions"),
        readStore<Member>(db, "members"),
        readStore<DuesPayment>(db, "dues"),
        readStore<Submission>(db, "submissions"),
        readStore<Budget>(db, "budgets"),
        readStore<Receipt>(db, "receipts"),
        readStore<AuditEntry>(db, "auditLog"),
      ]);
    const settings = (await readMeta(db, "settings")) as AppSettings | null;
    const firstAdmin = (await readMeta(db, "firstAdmin")) as LegacySnapshot["firstAdmin"];
    const hasData =
      transactions.length > 0 ||
      members.length > 0 ||
      dues.length > 0 ||
      submissions.length > 0 ||
      budgets.length > 0 ||
      receipts.length > 0 ||
      audit.length > 0 ||
      settings !== null;
    if (!hasData) return null;
    return {
      transactions,
      members,
      dues,
      submissions,
      budgets,
      receipts,
      audit,
      settings,
      firstAdmin,
    };
  } finally {
    db.close();
  }
}

/** Upload a legacy receipt blob to Convex storage, returning the storageId. */
async function uploadBlob(blob: Blob): Promise<string> {
  const uploadUrl = await convex.mutation(api.data.generateUploadUrl, {});
  const res = await fetch(uploadUrl, { method: "POST", body: blob });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Receipt upload failed (HTTP ${res.status})${body ? `: ${body.slice(0, 200)}` : ""}`,
    );
  }
  const { storageId } = (await res.json()) as { storageId: string };
  return storageId;
}

/** Highest numeric suffix in a set of `PREFIX-0001` strings, or 0. */
function maxSuffix(
  values: (string | null | undefined)[],
  prefix: string,
): number {
  let max = 0;
  for (const v of values) {
    if (!v || !v.startsWith(prefix)) continue;
    const n = parseInt(v.slice(prefix.length), 10);
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return max;
}

async function upsert(
  collection: string,
  id: string,
  value: unknown,
): Promise<void> {
  await convex.mutation(api.data.upsert, { collection, id, value });
}

/**
 * Push the legacy IndexedDB data into Convex exactly once. Safe to call on
 * every authenticated mount — it exits early when already done or when
 * Convex already holds records.
 */
export async function migrateLegacyData(): Promise<void> {
  if (typeof localStorage !== "undefined" && localStorage.getItem(MIGRATION_FLAG) === "1") {
    return;
  }
  try {
    // Another device already migrated (or this deployment started fresh)?
    const existing = (await convex.query(api.data.list, {
      collection: "transactions",
    })) as unknown[];
    if (existing.length > 0) {
      if (typeof localStorage !== "undefined") localStorage.setItem(MIGRATION_FLAG, "1");
      return;
    }

    const legacy = await readLegacySnapshot();
    if (!legacy) {
      if (typeof localStorage !== "undefined") localStorage.setItem(MIGRATION_FLAG, "1");
      return;
    }

    // Receipt attachments: move blobs into Convex storage.
    const transactions: Transaction[] = [];
    for (const t of legacy.transactions) {
      const receipt = t.receipt as (Transaction["receipt"] & { data?: Blob }) | null | undefined;
      if (receipt && receipt.data) {
        try {
          const storageId = await uploadBlob(receipt.data);
          transactions.push({
            ...t,
            receipt: { name: receipt.name, mime: receipt.mime, size: receipt.size, storageId },
          });
        } catch {
          transactions.push({ ...t, receipt: null });
        }
      } else {
        transactions.push(receipt ? { ...t, receipt: null } : t);
      }
    }

    for (const record of transactions) await upsert("transactions", record.id, record);
    for (const record of legacy.members) await upsert("members", record.id, record);
    for (const record of legacy.dues) await upsert("dues", record.id, record);
    for (const record of legacy.submissions) await upsert("submissions", record.id, record);
    for (const record of legacy.budgets) await upsert("budgets", record.id, record);
    for (const record of legacy.receipts) await upsert("receipts", record.id, record);
    for (const record of legacy.audit) await upsert("audit", record.id, record);
    if (legacy.settings) await upsert("settings", "main", legacy.settings);

    // Seed the sequence counters so new numbers continue after old ones.
    await convex.mutation(api.data.setSequence, {
      name: "tx-income",
      value: maxSuffix(
        transactions.map((t) => (t.type === "income" ? t.reference : null)),
        "INC-",
      ),
    });
    await convex.mutation(api.data.setSequence, {
      name: "tx-expense",
      value: maxSuffix(
        transactions.map((t) => (t.type === "expense" ? t.reference : null)),
        "EXP-",
      ),
    });
    await convex.mutation(api.data.setSequence, {
      name: "rcp-seq",
      value: maxSuffix(legacy.receipts.map((r) => r.number), "RCP-"),
    });
    // Membership-ID running numbers are per-area: each area's counter runs
    // independently (AD-...-001, AD-...-002, MA-...-001, ...), so seed one
    // counter per area from the highest number that area already holds.
    const areaMax = new Map<string, number>();
    for (const m of legacy.members) {
      const dash = m.memberId.indexOf("-");
      const area = dash > 0 ? m.memberId.slice(0, dash).toUpperCase() : "";
      const match = /-(\d{3})$/.exec(m.memberId);
      if (!area || !match) continue;
      const n = parseInt(match[1], 10);
      areaMax.set(area, Math.max(areaMax.get(area) ?? 0, n));
    }
    for (const [area, value] of areaMax) {
      await convex.mutation(api.data.setSequence, {
        name: `member-seq-${area}`,
        value,
      });
    }

    if (typeof localStorage !== "undefined") localStorage.setItem(MIGRATION_FLAG, "1");
  } catch (error) {
    logFailure("Migrating legacy on-device data", error);
  }
}
