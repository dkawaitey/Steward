/**
 * Steward data layer — Convex-backed, synced across every device.
 *
 * Records live in the Convex `records` table under a collection name. A tiny
 * pub/sub store mirrors the data in memory so React stays in sync via
 * useSyncExternalStore; a DataBridge component hydrates the stores from
 * Convex queries and pushes updates in real time (including changes made on
 * other devices). Mutations write to Convex, then update the local store.
 */

import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  MINISTRY_NAME,
  type ReceiptType,
  type SubmissionStatus,
} from "./constants";
import { convex } from "./convex-client";
import { api } from "@/convex/_generated/api";
import {
  CLEARABLE_COLLECTIONS,
  planClear,
  type ClearableCollection,
  type ClearPlan,
  type ClearRow,
} from "@/convex/collectionLinks";
import {
  classLeaderNameFor,
  duesReceiptFields,
  isBilledFor,
  periodLabel,
  reactivatesOnPayment,
} from "./dues";
import { officialName } from "./names";
import { applyMemberPatch, describeMemberChanges } from "./member-patch";
import { normalizeMember } from "./member-normalize";
import {
  submissionIncomeCounterparty,
  submissionIncomeRecorded as submissionIncomeRecordedIn,
} from "./submission-income";

export { applyMemberPatch, describeMemberChanges } from "./member-patch";

export type TransactionType = "income" | "expense";

export interface Transaction {
  id: string;
  type: TransactionType;
  category: string;
  /** Amount in minor units (pesewas), always non-negative. */
  amount: number;
  /** ISO date, YYYY-MM-DD. */
  date: string;
  /** income: donor / source · expense: vendor. */
  counterparty: string;
  /** income: received by · expense: paid by. */
  recordedBy: string;
  notes: string;
  /** Sequential reference, e.g. INC-0001 / EXP-0001. */
  reference: string;
  createdAt: number;
  updatedAt: number;
  /** Soft-delete timestamp; null = active. Records are never hard-deleted. */
  deletedAt: number | null;
  /** Internal team notes attached to this record. */
  comments?: TransactionComment[];
  /** Optional receipt attachment (stored in Convex file storage). */
  receipt?: TransactionReceipt | null;
}

export interface TransactionComment {
  id: string;
  text: string;
  author: string;
  createdAt: number;
}

export interface TransactionReceipt {
  name: string;
  mime: string;
  size: number;
  /** Convex file-storage id for the uploaded file. */
  storageId: string;
}

export interface TransactionInput {
  type: TransactionType;
  category: string;
  amount: number;
  date: string;
  counterparty: string;
  recordedBy: string;
  notes: string;
}

export function genId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/* ------------------------------------------------------------------ */
/* Pub/sub snapshot stores                                            */
/* ------------------------------------------------------------------ */

type Listener = () => void;

/**
 * Last-snapshot cache.
 *
 * Every store keeps a copy of its most recent snapshot in localStorage so a
 * repeat visit paints the ledger immediately instead of holding a spinner
 * through two or three server roundtrips (auth → members/role → ledger). The
 * cached copy is replaced the moment Convex answers, so it is only ever one
 * step behind. Nothing here is a second source of truth: reads still go
 * through Convex, and every screen that uses these stores sits behind
 * RequireAuth.
 */
const CACHE_PREFIX = "steward:cache:";
const CACHE_VERSION = 1;
const CACHE_WRITE_DELAY = 400;

const pendingWrites = new Map<string, unknown>();
let cacheWriteTimer: ReturnType<typeof setTimeout> | null = null;

function flushCachedWrites() {
  cacheWriteTimer = null;
  for (const [key, value] of pendingWrites) {
    pendingWrites.delete(key);
    try {
      localStorage.setItem(
        CACHE_PREFIX + key,
        JSON.stringify({ v: CACHE_VERSION, value }),
      );
    } catch {
      // Quota exceeded or storage unavailable — Convex stays authoritative.
    }
  }
}

function persistCache(key: string, value: unknown): void {
  if (typeof localStorage === "undefined") return;
  pendingWrites.set(key, value);
  if (cacheWriteTimer !== null) return;
  cacheWriteTimer = setTimeout(flushCachedWrites, CACHE_WRITE_DELAY);
}

function readCache<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { v?: number; value?: T };
    if (parsed.v !== CACHE_VERSION || parsed.value === undefined) return null;
    return parsed.value;
  } catch {
    return null;
  }
}

function createStore<T>(persistKey?: string) {
  const cached = persistKey ? readCache<readonly T[]>(persistKey) : null;
  const listeners = new Set<Listener>();
  let cache: readonly T[] = cached ?? [];
  let loaded = cached !== null;

  const persist = () => {
    if (persistKey) persistCache(persistKey, cache);
  };

  const notify = () => {
    for (const listener of listeners) listener();
  };

  return {
    subscribe(fn: Listener): () => void {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    getSnapshot(): readonly T[] {
      return cache;
    },
    getLoaded(): boolean {
      return loaded;
    },
    setCache(rows: readonly T[]): void {
      cache = rows;
      loaded = true;
      persist();
      notify();
    },
    /** Insert or replace a single record in the cache. */
    put(record: T & { id: string }): void {
      cache = [
        ...cache.filter((r) => (r as { id: string }).id !== record.id),
        record,
      ];
      loaded = true;
      persist();
      notify();
    },
    remove(id: string): void {
      cache = cache.filter((r) => (r as { id: string }).id !== id);
      persist();
      notify();
    },
  };
}

const transactionsStore = createStore<Transaction>("transactions");
const membersStore = createStore<Member>("members");

/* ------------------------------------------------------------------ */
/* Transactions store                                                  */
/* ------------------------------------------------------------------ */

export function subscribeTransactions(fn: Listener): () => void {
  return transactionsStore.subscribe(fn);
}

export function getTransactionsSnapshot(): readonly Transaction[] {
  return transactionsStore.getSnapshot();
}

export function getLoadedSnapshot(): boolean {
  return transactionsStore.getLoaded();
}

/** Active (non-deleted) transactions, newest first. */
export function activeTransactions(txs: readonly Transaction[]): Transaction[] {
  return txs
    .filter((t) => t.deletedAt === null)
    .sort((a, b) =>
      a.date === b.date ? b.createdAt - a.createdAt : b.date.localeCompare(a.date),
    );
}

/** Hydrate the store from Convex (called by DataBridge). */
export function setTransactionsCache(rows: readonly Transaction[]): void {
  transactionsStore.setCache(rows);
}

/* ------------------------------------------------------------------ */
/* Convex helpers                                                      */
/* ------------------------------------------------------------------ */

async function upsertRecord(
  collection: string,
  record: { id: string },
): Promise<void> {
  await convex.mutation(api.data.upsert, {
    collection,
    id: record.id,
    value: record as unknown as Record<string, unknown>,
  });
}

async function removeRecord(collection: string, id: string): Promise<void> {
  await convex.mutation(api.data.remove, { collection, id });
}

async function nextSeq(name: string): Promise<number> {
  return await convex.mutation(api.data.nextSequence, { name });
}

/* ------------------------------------------------------------------ */
/* Transactions mutations                                             */
/* ------------------------------------------------------------------ */

export interface CreateTransactionOptions {
  /** Who recorded it — used to attribute the auto-generated receipt. */
  actor?: AuditActor;
  /** Default true — every recorded transaction gets an official receipt. */
  generateReceipt?: boolean;
  /**
   * Who issued the auto-generated receipt. Defaults to the recorder
   * (`input.recordedBy`) when not provided.
   */
  issuedBy?: string;
}

export async function createTransaction(
  input: TransactionInput,
  options: CreateTransactionOptions = {},
): Promise<Transaction> {
  const prefix = input.type === "income" ? "INC" : "EXP";
  const seq = await nextSeq(input.type === "income" ? "tx-income" : "tx-expense");
  const now = Date.now();
  const record: Transaction = {
    id: genId(),
    ...input,
    reference: `${prefix}-${String(seq).padStart(4, "0")}`,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  await upsertRecord("transactions", record);
  transactionsStore.put(record);
  // Every recorded transaction automatically gets an official receipt.
  if (options.generateReceipt !== false) {
    const actor =
      options.actor ?? {
        name: input.recordedBy || "Staff",
        email: null,
        memberId: null,
      };
    await createReceipt(
      {
        type: input.type === "income" ? "Income" : "Expense",
        particulars: `${input.category} — ${input.counterparty}`,
        amount: input.amount,
        date: input.date,
        receivedBy: input.recordedBy,
        reference: record.reference,
        issuedBy: options.issuedBy?.trim() || input.recordedBy,
        transactionId: record.id,
      },
      actor,
    );
  }
  return record;
}

export type TransactionPatch = Pick<
  Transaction,
  "category" | "amount" | "date" | "counterparty" | "recordedBy" | "notes"
>;

export async function updateTransaction(
  id: string,
  patch: Partial<TransactionPatch>,
): Promise<void> {
  const existing = transactionsStore
    .getSnapshot()
    .find((t) => t.id === id);
  if (!existing) {
    throw new Error("Transaction not found");
  }
  const next: Transaction = { ...existing, ...patch, updatedAt: Date.now() };
  await upsertRecord("transactions", next);
  transactionsStore.put(next);
}

/** Soft-delete — the record stays, just flagged. Linked receipts follow. */
export async function deleteTransaction(
  id: string,
  actor?: AuditActor,
): Promise<void> {
  const existing = transactionsStore
    .getSnapshot()
    .find((t) => t.id === id);
  if (!existing) {
    throw new Error("Transaction not found");
  }
  const next: Transaction = {
    ...existing,
    deletedAt: Date.now(),
    updatedAt: Date.now(),
  };
  await upsertRecord("transactions", next);
  transactionsStore.put(next);
  const sourceActor = actor ?? {
    name: existing.recordedBy || "Staff",
    email: null,
    memberId: null,
  };
  for (const receipt of linkedReceipts("transactionId", id)) {
    if (receipt.deletedAt === null) {
      await softDeleteRecord<Receipt>(
        "receipts",
        receipt.id,
        sourceActor,
        "receipts",
        "Receipt deleted with transaction",
        `Receipt ${receipt.number} removed automatically with transaction ${existing.reference}`,
      );
    }
  }
}

/** Restore a soft-deleted transaction from the recycle bin. */
export async function restoreTransaction(
  id: string,
  actor: AuditActor,
): Promise<void> {
  const existing = transactionsStore
    .getSnapshot()
    .find((t) => t.id === id);
  if (!existing) throw new Error("Transaction not found");
  const next: Transaction = {
    ...existing,
    deletedAt: null,
    updatedAt: Date.now(),
  };
  await upsertRecord("transactions", next);
  transactionsStore.put(next);
  await writeAudit({
    ...actorOf(actor),
    action: "Transaction restored",
    module: "treasury",
    recordId: id,
  });
  for (const receipt of linkedReceipts("transactionId", id)) {
    if (receipt.deletedAt !== null) {
      await restoreRecord<Receipt>(
        "receipts",
        receipt.id,
        actor,
        "receipts",
        `Receipt restored with transaction ${existing.reference}`,
      );
    }
  }
}

/** Permanently erase a transaction (requires confirmation + authorization). */
export async function purgeTransaction(
  id: string,
  actor: AuditActor,
): Promise<void> {
  const existing = transactionsStore
    .getSnapshot()
    .find((t) => t.id === id);
  if (!existing) throw new Error("Transaction not found");
  await removeRecord("transactions", id);
  transactionsStore.remove(id);
  await writeAudit({
    ...actorOf(actor),
    action: "Transaction permanently deleted",
    module: "treasury",
    recordId: id,
    previous: JSON.stringify({ reference: existing.reference, amount: existing.amount }),
  });
  for (const receipt of linkedReceipts("transactionId", id)) {
    await purgeRecord<Receipt>(
      "receipts",
      receipt.id,
      actor,
      "receipts",
      `Receipt permanently deleted with transaction ${existing.reference}`,
    );
  }
}

/** Permanently clear the whole ledger (admin data tool). */
export async function clearAllData(): Promise<void> {
  await convex.mutation(api.data.clearAll, { confirm: "ERASE ALL DATA" });
  transactionsStore.setCache([]);
  membersStore.setCache([]);
  for (const name of ["dues", "submissions", "budgets", "receipts", "audit"] as const) {
    getOrCreateCollectionStore(name).setCache([]);
  }
}

/** Record types the "clear selected data" tool can erase, in display order. */
export { CLEARABLE_COLLECTIONS };
export type { ClearableCollection };

/** Every clearable row currently cached on this device, in planner shape. */
function clearableRows(): ClearRow[] {
  const rows: ClearRow[] = [];
  const add = (collection: string, list: readonly unknown[]) => {
    for (const record of list) {
      const id = (record as { id?: unknown }).id;
      if (typeof id === "string") {
        rows.push({ collection, id, value: record as Record<string, unknown> });
      }
    }
  };
  add("transactions", transactionsStore.getSnapshot());
  add("members", membersStore.getSnapshot());
  for (const name of ["dues", "submissions", "budgets", "receipts"] as const) {
    add(name, getOrCreateCollectionStore(name).getSnapshot());
  }
  return rows;
}

/**
 * What a selective wipe would erase, including the records linked to it.
 *
 * The confirmation dialog shows this so an Administrator is warned before a
 * wipe would leave a receipt, dues payment or submission pointing at a record
 * that no longer exists. The server recomputes the same plan when it runs.
 */
export function previewClearData(
  collections: ClearableCollection[],
): ClearPlan {
  return planClear(collections, clearableRows());
}

/**
 * Permanently clear only the chosen record types (admin data tool).
 *
 * Linked records the selection would orphan are erased (or unlinked) with it —
 * see planClear in convex/collectionLinks.ts. The audit trail and ministry
 * settings are never cleared here, otherwise the wipe would erase the record of
 * its own action.
 */
export async function clearSelectedData(
  collections: ClearableCollection[],
): Promise<{ deleted: number; linked: number }> {
  if (collections.length === 0) {
    throw new Error("Choose at least one kind of data to clear.");
  }
  const result = await convex.mutation(api.data.clearCollections, {
    collections: [...collections],
    confirm: "CLEAR SELECTED DATA",
  });
  // Every collection the wipe touched, including cascaded ones, must drop its
  // stale cache — otherwise the removed rows keep showing until a reload.
  const touched: string[] = result.touched ?? collections;
  for (const name of touched) {
    if (name === "transactions") transactionsStore.setCache([]);
    else if (name === "members") membersStore.setCache([]);
    else getOrCreateCollectionStore(name as CollectionName).setCache([]);
  }
  return {
    deleted: result.deleted,
    linked: (result.linked ?? []).reduce(
      (total: number, entry: { count: number }) => total + entry.count,
      0,
    ),
  };
}

/* ------------------------------------------------------------------ */
/* Comments & receipts                                                 */
/* ------------------------------------------------------------------ */

export async function addComment(
  transactionId: string,
  text: string,
  author: string,
): Promise<void> {
  const existing = transactionsStore
    .getSnapshot()
    .find((t) => t.id === transactionId);
  if (!existing) {
    throw new Error("Transaction not found");
  }
  const comment: TransactionComment = {
    id: genId(),
    text: text.trim(),
    author: author.trim() || "Staff",
    createdAt: Date.now(),
  };
  const next: Transaction = {
    ...existing,
    comments: [...(existing.comments ?? []), comment],
    updatedAt: Date.now(),
  };
  await upsertRecord("transactions", next);
  transactionsStore.put(next);
}

export async function attachReceipt(
  transactionId: string,
  file: File,
): Promise<void> {
  const existing = transactionsStore
    .getSnapshot()
    .find((t) => t.id === transactionId);
  if (!existing) {
    throw new Error("Transaction not found");
  }
  // Server-side gated: only roles that may record transactions/receipts can
  // mint an upload URL.
  const uploadUrl = await convex.mutation(api.data.generateUploadUrl, {});
  const res = await fetch(uploadUrl, { method: "POST", body: file });
  if (!res.ok) {
    // The reason is private (logged, not shown) — keep it for the Error Log.
    const body = await res.text().catch(() => "");
    throw new Error(
      `Receipt upload failed (HTTP ${res.status})${body ? `: ${body.slice(0, 200)}` : ""}`,
    );
  }
  const { storageId } = (await res.json()) as { storageId: string };
  const receipt: TransactionReceipt = {
    name: file.name || "receipt",
    mime: file.type || "application/octet-stream",
    size: file.size,
    storageId,
  };
  const next: Transaction = { ...existing, receipt, updatedAt: Date.now() };
  await upsertRecord("transactions", next);
  transactionsStore.put(next);
}

export async function removeReceipt(transactionId: string): Promise<void> {
  const existing = transactionsStore
    .getSnapshot()
    .find((t) => t.id === transactionId);
  if (!existing) {
    throw new Error("Transaction not found");
  }
  const next: Transaction = { ...existing, receipt: null, updatedAt: Date.now() };
  await upsertRecord("transactions", next);
  transactionsStore.put(next);
}

/* ------------------------------------------------------------------ */
/* Settings (team preferences, synced)                                 */
/* ------------------------------------------------------------------ */

export interface DuesChangeRecord {
  previousAmount: number;
  newAmount: number;
  effectiveFrom: string;
  changedBy: string;
  changedAt: number;
  reason: string;
}

export interface AppSettings {
  ministryName: string;
  incomeCategories: string[];
  expenseCategories: string[];
  /** Monthly dues per active member, in pesewas. Never hard-coded in pages. */
  monthlyDues: number;
  /** Complete history of dues amount changes. */
  duesHistory: DuesChangeRecord[];
  /** Payment instructions used in dues reminders. */
  paymentInstructions: string;
  /** Destination Google account for report uploads (set by the Administrator). */
  driveDestinationEmail: string;
  /**
   * Folder inside the destination account. Either a name (found, or created on
   * first upload) or a Drive folder ID pasted from the folder's URL.
   */
  driveFolder: string;
  /** Optional explicit Drive folder ID — wins over the name above. */
  driveFolderId: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  ministryName: MINISTRY_NAME,
  incomeCategories: [...INCOME_CATEGORIES],
  expenseCategories: [...EXPENSE_CATEGORIES],
  monthlyDues: 1000,
  duesHistory: [],
  paymentInstructions:
    "Pay your monthly dues to your Class Leader by the last Sunday of the month. Thank you for your faithful giving.",
  driveDestinationEmail: "",
  driveFolder: "",
  driveFolderId: "",
};

const settingsListeners = new Set<Listener>();
// Merged over the defaults so a cache written by an older build still has
// every field the current screens read.
const cachedSettings = readCache<Partial<AppSettings>>("settings");
let settingsCache: AppSettings = { ...DEFAULT_SETTINGS, ...cachedSettings };
let settingsLoaded = cachedSettings !== null;

function notifySettings() {
  for (const listener of settingsListeners) listener();
}

export async function saveSettings(patch: Partial<AppSettings>): Promise<void> {
  const next: AppSettings = { ...settingsCache, ...patch };
  await convex.mutation(api.data.upsert, {
    collection: "settings",
    id: "main",
    value: next as unknown as Record<string, unknown>,
  });
  settingsCache = next;
  settingsLoaded = true;
  persistCache("settings", next);
  notifySettings();
}

export function subscribeSettings(fn: Listener): () => void {
  settingsListeners.add(fn);
  return () => {
    settingsListeners.delete(fn);
  };
}

export function getSettingsSnapshot(): AppSettings {
  return settingsCache;
}

/** Hydrate settings from Convex (called by DataBridge). */
export function setSettingsCache(settings: AppSettings): void {
  settingsCache = settings;
  settingsLoaded = true;
  persistCache("settings", settings);
  notifySettings();
}

export function getSettingsLoadedSnapshot(): boolean {
  return settingsLoaded;
}

/* ------------------------------------------------------------------ */
/* First-account (initial Administrator) marker                        */
/* ------------------------------------------------------------------ */

export interface FirstAdminRecord {
  email: string;
  name: string | null;
  claimedAt: number;
}

const FIRST_ADMIN_KEY = "steward:first-admin";

export async function getFirstAdminLocal(): Promise<FirstAdminRecord | null> {
  try {
    const raw = localStorage.getItem(FIRST_ADMIN_KEY);
    return raw ? (JSON.parse(raw) as FirstAdminRecord) : null;
  } catch {
    return null;
  }
}

export async function saveFirstAdminLocal(
  record: FirstAdminRecord,
): Promise<void> {
  try {
    localStorage.setItem(FIRST_ADMIN_KEY, JSON.stringify(record));
  } catch {
    // storage unavailable — the Convex query remains authoritative
  }
}

const firstAdminListeners = new Set<Listener>();
// Resolved state survives a reload: `record: null` means "asked Convex, there
// is no first account yet", which is different from "not asked yet" — without
// that distinction the shell would sit on its loading state on every launch.
const cachedFirstAdmin = readCache<{ record: FirstAdminRecord | null }>(
  "first-admin",
);
let firstAdminCache: FirstAdminRecord | null = cachedFirstAdmin?.record ?? null;
let firstAdminLoaded = cachedFirstAdmin !== null;

function notifyFirstAdmin() {
  for (const listener of firstAdminListeners) listener();
}

export function subscribeFirstAdmin(fn: Listener): () => void {
  firstAdminListeners.add(fn);
  return () => {
    firstAdminListeners.delete(fn);
  };
}

export function getFirstAdminSnapshot(): FirstAdminRecord | null {
  return firstAdminCache;
}

export function getFirstAdminLoadedSnapshot(): boolean {
  return firstAdminLoaded;
}

/** Update the in-memory cache (after a fresh claim or a Convex push). */
export function setFirstAdminCache(record: FirstAdminRecord | null): void {
  firstAdminCache = record;
  firstAdminLoaded = true;
  persistCache("first-admin", { record });
  notifyFirstAdmin();
}

/* ------------------------------------------------------------------ */
/* Backup export                                                       */
/* ------------------------------------------------------------------ */

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () =>
      reject(reader.error ?? new Error("Could not read file"));
    reader.readAsDataURL(blob);
  });
}

/** Serialise the full ledger (settings + records incl. receipt files). */
export async function exportDatabase(): Promise<string> {
  const all = [...transactionsStore.getSnapshot()];
  const members = [...membersStore.getSnapshot()];
  const settings = settingsCache;
  const dues = [...getOrCreateCollectionStore<DuesPayment>("dues").getSnapshot()];
  const submissions = [
    ...getOrCreateCollectionStore<Submission>("submissions").getSnapshot(),
  ];
  const budgets = [...getOrCreateCollectionStore<Budget>("budgets").getSnapshot()];
  const receipts = [...getOrCreateCollectionStore<Receipt>("receipts").getSnapshot()];
  const audit = [...getOrCreateCollectionStore<AuditEntry>("audit").getSnapshot()];

  const transactions = await Promise.all(
    all.map(async (t) => {
      if (!t.receipt?.storageId) return { ...t, receipt: undefined };
      try {
        const url = await convex.query(api.data.getFileUrl, {
          storageId: t.receipt.storageId,
        });
        if (!url) return { ...t, receipt: undefined };
        const blob = await (await fetch(url)).blob();
        return {
          ...t,
          receipt: { ...t.receipt, data: await blobToDataUrl(blob) },
        };
      } catch {
        return { ...t, receipt: undefined };
      }
    }),
  );

  return JSON.stringify(
    {
      app: "steward",
      exportedAt: new Date().toISOString(),
      settings,
      members,
      transactions,
      dues,
      submissions,
      budgets,
      receipts,
      audit,
    },
    null,
    2,
  );
}

/* ------------------------------------------------------------------ */
/* Members                                                             */
/* ------------------------------------------------------------------ */

export interface Member {
  id: string;
  /** Membership ID, e.g. AD-1607-2026-001 (area + date joined + running number). */
  memberId: string;
  name: string;
  gender: string;
  phone: string;
  email: string;
  location: string;
  className: string;
  /** Ministry position — the source of truth for the system role. */
  leadershipPosition: string;
  membershipStatus: "active" | "inactive";
  /**
   * Set when an Administrator (or the Member Directory form) chose the status
   * by hand. The automatic three-missed-dues rule leaves such members alone,
   * so a manual re-activation is not undone by the next monthly run.
   */
  membershipStatusManual?: boolean;
  membershipDate: string;
  /**
   * First dues period (YYYY-MM) this member is billed for — set when the member
   * is added. `null` means every period (records that pre-date the field).
   */
  duesStartPeriod: string | null;
  notes: string;
  /** Email of the linked Steward login account, if any. */
  accountLinkedEmail: string | null;
  /** Name fallback for linking when the login account has no email. */
  accountLinkedName: string | null;
  accountLinkedAt: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  /** Administrator who also serves as Class Leader of their class. */
  alsoClassLeader: boolean;
}

export function subscribeMembers(fn: Listener): () => void {
  return membersStore.subscribe(fn);
}

export function getMembersSnapshot(): readonly Member[] {
  return membersStore.getSnapshot();
}

export function getMembersLoadedSnapshot(): boolean {
  return membersStore.getLoaded();
}

/** Hydrate members from Convex (called by DataBridge). */
export function setMembersCache(rows: readonly Member[]): void {
  membersStore.setCache(rows.map(normalizeMember));
}

/** Active members, sorted by name. */
export function activeMembers(members: readonly Member[]): Member[] {
  return members
    .filter((m) => m.deletedAt === null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/* ------------------------------------------------------------------ */
/* Generic collection store (dues, submissions, budgets, receipts, audit) */
/* ------------------------------------------------------------------ */

export type CollectionName = "dues" | "submissions" | "budgets" | "receipts" | "audit";

export interface CollectionRegistry<T> {
  subscribe(fn: Listener): () => void;
  getSnapshot(): readonly T[];
  getLoaded(): boolean;
}

interface CollectionStore<T> extends CollectionRegistry<T> {
  setCache(rows: readonly T[]): void;
  put(record: T & { id: string }): void;
  remove(id: string): void;
}

const collectionStores = new Map<string, CollectionStore<unknown>>();

function getOrCreateCollectionStore<T>(name: CollectionName): CollectionStore<T> {
  const existing = collectionStores.get(name) as CollectionStore<T> | undefined;
  if (existing) return existing;
  const store = createStore<T>(name) as unknown as CollectionStore<T>;
  collectionStores.set(name, store as CollectionStore<unknown>);
  return store;
}

export function registryFor<T>(name: CollectionName): CollectionRegistry<T> {
  const store = getOrCreateCollectionStore<T>(name);
  return {
    subscribe: store.subscribe,
    getSnapshot: store.getSnapshot,
    getLoaded: store.getLoaded,
  };
}

/** Hydrate a collection from Convex (called by DataBridge). */
export function setCollectionCache(name: CollectionName, rows: readonly unknown[]): void {
  getOrCreateCollectionStore(name).setCache(rows);
}

/** Re-fetch a collection from Convex into the local store. */
export async function refreshCollection(name: CollectionName): Promise<void> {
  const rows = (await convex.query(api.data.list, {
    collection: name,
  })) as unknown[];
  getOrCreateCollectionStore(name).setCache(rows);
}

/* ------------------------------------------------------------------ */
/* Audit log                                                           */
/* ------------------------------------------------------------------ */

export async function writeAudit(
  entry: Omit<AuditEntry, "id" | "timestamp">,
): Promise<void> {
  const record: AuditEntry = {
    ...entry,
    id: genId(),
    timestamp: Date.now(),
    recordId: entry.recordId ?? null,
    previous: entry.previous ?? null,
    next: entry.next ?? null,
    reason: entry.reason ?? null,
  };
  await upsertRecord("audit", record);
  getOrCreateCollectionStore<AuditEntry>("audit").put(record);
}

function actorOf(actor: AuditActor): {
  actorName: string;
  actorEmail: string | null;
  memberId: string | null;
} {
  return {
    actorName: actor.name || "Staff",
    actorEmail: actor.email ?? null,
    memberId: actor.memberId ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* Shared soft-delete / restore / purge helpers                        */
/* ------------------------------------------------------------------ */

type SoftDeletable = { id: string; deletedAt: number | null };

async function softDeleteRecord<T extends SoftDeletable>(
  name: CollectionName,
  id: string,
  actor: AuditActor,
  module: string,
  action: string,
  reason?: string,
): Promise<void> {
  const store = getOrCreateCollectionStore<T>(name);
  const existing = store.getSnapshot().find((r) => r.id === id);
  if (!existing) throw new Error("Record not found");
  const next = { ...existing, deletedAt: Date.now(), updatedAt: Date.now() };
  await upsertRecord(name, next as unknown as { id: string } & Record<string, unknown>);
  store.put(next);
  await writeAudit({
    ...actorOf(actor),
    action,
    module,
    recordId: id,
    previous: JSON.stringify(existing),
    reason: reason ?? null,
  });
}

async function restoreRecord<T extends SoftDeletable>(
  name: CollectionName,
  id: string,
  actor: AuditActor,
  module: string,
  action = "Record restored",
): Promise<void> {
  const store = getOrCreateCollectionStore<T>(name);
  const existing = store.getSnapshot().find((r) => r.id === id);
  if (!existing) throw new Error("Record not found");
  const next = { ...existing, deletedAt: null, updatedAt: Date.now() };
  await upsertRecord(name, next as unknown as { id: string } & Record<string, unknown>);
  store.put(next);
  await writeAudit({
    ...actorOf(actor),
    action,
    module,
    recordId: id,
    previous: JSON.stringify(existing),
  });
}

async function purgeRecord<T extends SoftDeletable>(
  name: CollectionName,
  id: string,
  actor: AuditActor,
  module: string,
  action = "Permanently deleted",
): Promise<void> {
  const store = getOrCreateCollectionStore<T>(name);
  const existing = store.getSnapshot().find((r) => r.id === id);
  if (!existing) throw new Error("Record not found");
  await removeRecord(name, id);
  store.remove(id);
  await writeAudit({
    ...actorOf(actor),
    action,
    module,
    recordId: id,
    previous: JSON.stringify(existing),
  });
}

/** Receipts linked to a source record (transaction, submission or dues payment). */
function linkedReceipts(
  key: "transactionId" | "submissionId" | "duesPaymentId",
  id: string,
): Receipt[] {
  return getOrCreateCollectionStore<Receipt>("receipts")
    .getSnapshot()
    .filter((r) => r[key] === id);
}

/**
 * Issue the official receipt a paid dues record produces. Waived periods are
 * excused, so callers check that first.
 */
async function issueDuesReceipt(
  record: DuesPayment,
  actor: AuditActor,
): Promise<void> {
  const members = membersStore.getSnapshot();
  const member = members.find((m) => m.id === record.memberId);
  // Dues are received by the class's Class Leader, even when an
  // Administrator records the payment for the class. Fall back to whoever
  // recorded it when the class has no leader on the register.
  const receivedBy = classLeaderNameFor(members, member?.className ?? "");
  await createReceipt(
    {
      type: "Monthly Dues",
      particulars: `Monthly dues — ${periodLabel(record.period)}`,
      amount: record.amountPaid,
      date: record.paidAt,
      receivedBy: receivedBy ?? record.recordedBy,
      issuedBy: record.recordedBy,
      ...duesReceiptFields(record, member),
      duesPaymentId: record.id,
    },
    actor,
  );
}

/**
 * Keep an issued dues receipt in step with a corrected payment: same number
 * and verification code, new amount and date.
 */
async function correctDuesReceipt(
  receipt: Receipt,
  record: DuesPayment,
  actor: AuditActor,
): Promise<void> {
  const amount = record.amountPaid;
  const date = record.paidAt;
  if (receipt.amount === amount && receipt.date === date) return;
  const store = getOrCreateCollectionStore<Receipt>("receipts");
  const next: Receipt = { ...receipt, amount, date, updatedAt: Date.now() };
  await upsertRecord("receipts", next);
  store.put(next);
  await writeAudit({
    ...actorOf(actor),
    memberId: record.memberId,
    action: "Receipt corrected",
    module: "receipts",
    recordId: receipt.id,
    previous: JSON.stringify({ amount: receipt.amount, date: receipt.date }),
    next: JSON.stringify({ amount: next.amount, date: next.date }),
    reason: `Payment corrected for ${periodLabel(record.period)}`,
  });
}

/* ------------------------------------------------------------------ */
/* Members — the Member Directory is the source of truth               */
/* ------------------------------------------------------------------ */

export interface MemberInput {
  name: string;
  gender: string;
  phone: string;
  email: string;
  location: string;
  className: string;
  position: string;
  membershipStatus: "active" | "inactive";
  membershipDate: string;
  /** First period billed; omit for "every period". */
  duesStartPeriod?: string | null;
  notes: string;
  /** Administrator who also serves as Class Leader of their class. */
  alsoClassLeader?: boolean;
}

/** Area code embedded in a membership ID (the segment before the first dash). */
function memberIdArea(memberId: string): string | null {
  const dash = memberId.indexOf("-");
  if (dash <= 0) return null;
  return memberId.slice(0, dash).toUpperCase();
}

/**
 * Highest running number already used by members of a given area code, or 0.
 * Each area's numbering is independent: it continues across members sharing
 * the same area and restarts from 001 when the area changes.
 */
function maxAreaSuffix(areaCode: string, members: readonly Member[]): number {
  let max = 0;
  for (const m of members) {
    if (memberIdArea(m.memberId) !== areaCode) continue;
    const match = /-(\d{3})$/.exec(m.memberId);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  }
  return max;
}

/**
 * Generate a membership ID in the format AREA-DDMM-YYYY-NNN, e.g.
 * AD-1607-2026-001 (first two letters of the area, join date, running number).
 * The running number is continuous per area and resets to 001 for a new area.
 */
export function generateMembershipId(
  input: Pick<MemberInput, "location" | "membershipDate">,
  all: Member[],
): string {
  const areaCode =
    input.location.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 2) ||
    "NA";
  const date = input.membershipDate
    ? new Date(`${input.membershipDate}T00:00:00`)
    : new Date();
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const yyyy = date.getFullYear();
  return `${areaCode}-${dd}${mm}-${yyyy}-${String(maxAreaSuffix(areaCode, all) + 1).padStart(3, "0")}`;
}

export async function createMember(
  input: MemberInput,
  actor: AuditActor,
): Promise<Member> {
  const areaCode =
    input.location.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 2) ||
    "NA";
  // One atomic counter per area: numbering is continuous within an area and
  // restarts at 001 when the area changes.
  const seq = await nextSeq(`member-seq-${areaCode}`);
  // Guard against colliding with members created before per-area counters
  // existed: never mint a number a same-area member already holds.
  const number = Math.max(
    seq,
    maxAreaSuffix(areaCode, membersStore.getSnapshot()) + 1,
  );
  const date = input.membershipDate
    ? new Date(`${input.membershipDate}T00:00:00`)
    : new Date();
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const yyyy = date.getFullYear();
  const memberId = `${areaCode}-${dd}${mm}-${yyyy}-${String(number).padStart(3, "0")}`;
  const now = Date.now();
  const record: Member = {
    id: genId(),
    memberId,
    name: input.name.trim(),
    gender: input.gender,
    phone: input.phone,
    email: input.email,
    location: input.location,
    className: input.className,
    leadershipPosition: input.position,
    membershipStatus: input.membershipStatus,
    membershipDate: input.membershipDate,
    duesStartPeriod: input.duesStartPeriod ?? null,
    notes: input.notes,
    accountLinkedEmail: null,
    accountLinkedName: null,
    accountLinkedAt: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    alsoClassLeader: input.alsoClassLeader ?? false,
  };
  await upsertRecord("members", record);
  membersStore.put(record);
  await writeAudit({
    ...actorOf(actor),
    memberId: record.id,
    action: "Member created",
    module: "members",
    recordId: record.id,
    next: JSON.stringify({
      name: record.name,
      className: record.className,
      position: record.leadershipPosition,
    }),
  });
  return record;
}

export interface MemberPatch {
  name?: string;
  gender?: string;
  phone?: string;
  email?: string;
  location?: string;
  className?: string;
  position?: string;
  membershipStatus?: "active" | "inactive";
  membershipDate?: string;
  duesStartPeriod?: string | null;
  notes?: string;
  alsoClassLeader?: boolean;
}

export async function updateMember(
  id: string,
  patch: MemberPatch,
  actor: AuditActor,
  reason?: string,
): Promise<void> {
  const existing = membersStore.getSnapshot().find((m) => m.id === id);
  if (!existing) throw new Error("Member not found");
  const next = applyMemberPatch(existing, patch);
  await upsertRecord("members", next);
  membersStore.put(next);
  const changes = describeMemberChanges(existing, next);
  await writeAudit({
    ...actorOf(actor),
    memberId: id,
    action: changes?.roleRelevant
      ? "Member edited — position/class/status changed (system role re-derived automatically)"
      : "Member edited",
    module: "members",
    recordId: id,
    previous: changes?.previous ?? null,
    next: changes?.next ?? null,
    reason: reason ?? null,
  });
}

/**
 * Mark a member active or inactive by hand (Members page quick action).
 *
 * The manual decision wins over automation: `membershipStatusManual` stops the
 * monthly dormancy job from flipping the member back, which is what makes
 * activating a member who is behind on dues actually stick.
 */
export async function setMemberStatus(
  id: string,
  status: "active" | "inactive",
  actor: AuditActor,
): Promise<void> {
  const existing = membersStore.getSnapshot().find((m) => m.id === id);
  if (!existing) throw new Error("Member not found");
  const next: Member = {
    ...existing,
    membershipStatus: status,
    membershipStatusManual: true,
    updatedAt: Date.now(),
  };
  await upsertRecord("members", next);
  membersStore.put(next);
  await writeAudit({
    ...actorOf(actor),
    memberId: id,
    action: status === "active" ? "Member marked active" : "Member marked inactive",
    module: "members",
    recordId: id,
    previous: existing.membershipStatus,
    next: status,
  });
}

export async function deleteMember(
  id: string,
  actor: AuditActor,
  reason?: string,
): Promise<void> {
  const existing = membersStore.getSnapshot().find((m) => m.id === id);
  if (!existing) throw new Error("Member not found");
  const next: Member = {
    ...existing,
    deletedAt: Date.now(),
    updatedAt: Date.now(),
  };
  await upsertRecord("members", next);
  membersStore.put(next);
  await writeAudit({
    ...actorOf(actor),
    memberId: id,
    action: "Member deleted",
    module: "members",
    recordId: id,
    previous: JSON.stringify({ name: existing.name, className: existing.className }),
    reason: reason ?? null,
  });
}

export async function restoreMember(id: string, actor: AuditActor): Promise<void> {
  const existing = membersStore.getSnapshot().find((m) => m.id === id);
  if (!existing) throw new Error("Member not found");
  const next: Member = { ...existing, deletedAt: null, updatedAt: Date.now() };
  await upsertRecord("members", next);
  membersStore.put(next);
  await writeAudit({
    ...actorOf(actor),
    memberId: id,
    action: "Member restored",
    module: "members",
    recordId: id,
  });
}

export async function purgeMember(id: string, actor: AuditActor): Promise<void> {
  const existing = membersStore.getSnapshot().find((m) => m.id === id);
  if (!existing) throw new Error("Member not found");
  await removeRecord("members", id);
  membersStore.remove(id);
  await writeAudit({
    ...actorOf(actor),
    memberId: id,
    action: "Member permanently deleted",
    module: "members",
    recordId: id,
    previous: JSON.stringify({ name: existing.name, className: existing.className }),
  });
}

export async function linkAccount(
  memberId: string,
  email: string | null,
  name: string | null,
  actor: AuditActor,
): Promise<void> {
  const existing = membersStore.getSnapshot().find((m) => m.id === memberId);
  if (!existing) throw new Error("Member not found");
  const next: Member = {
    ...existing,
    accountLinkedEmail: email,
    accountLinkedName: name,
    accountLinkedAt: Date.now(),
    updatedAt: Date.now(),
  };
  await upsertRecord("members", next);
  membersStore.put(next);
  await writeAudit({
    ...actorOf(actor),
    memberId,
    action: "Login account linked to member",
    module: "user-management",
    recordId: memberId,
    next: email ?? name ?? "",
  });
}

export async function unlinkAccount(memberId: string, actor: AuditActor): Promise<void> {
  const existing = membersStore.getSnapshot().find((m) => m.id === memberId);
  if (!existing) throw new Error("Member not found");
  const next: Member = {
    ...existing,
    accountLinkedEmail: null,
    accountLinkedName: null,
    accountLinkedAt: null,
    updatedAt: Date.now(),
  };
  await upsertRecord("members", next);
  membersStore.put(next);
  await writeAudit({
    ...actorOf(actor),
    memberId,
    action: "Login account unlinked from member",
    module: "user-management",
    recordId: memberId,
  });
}

/* ------------------------------------------------------------------ */
/* Monthly dues payments                                               */
/* ------------------------------------------------------------------ */

export interface DuesPayment {
  id: string;
  memberId: string;
  /** Period key YYYY-MM. */
  period: string;
  /** Amount due for the period (pesewas). */
  amountDue: number;
  amountPaid: number;
  method: string;
  /** ISO date of the payment. */
  paidAt: string;
  recordedBy: string;
  notes: string;
  /** Member excused for the period. */
  waived?: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface DuesPaymentInput {
  memberId: string;
  period: string;
  amountDue: number;
  amountPaid: number;
  method: string;
  paidAt: string;
  recordedBy: string;
  notes: string;
  waived?: boolean;
}

export type DuesPaymentPatch = Partial<Omit<DuesPaymentInput, "memberId" | "period">>;

export async function createDuesPayment(
  input: DuesPaymentInput,
  actor: AuditActor,
): Promise<DuesPayment> {
  const now = Date.now();
  const record: DuesPayment = {
    id: genId(),
    memberId: input.memberId,
    period: input.period,
    amountDue: input.amountDue,
    amountPaid: input.waived ? 0 : input.amountPaid,
    method: input.waived ? "Waived" : input.method,
    paidAt: input.paidAt,
    recordedBy: input.recordedBy,
    notes: input.notes,
    waived: input.waived ?? false,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  await upsertRecord("dues", record);
  getOrCreateCollectionStore<DuesPayment>("dues").put(record);
  await writeAudit({
    ...actorOf(actor),
    memberId: input.memberId,
    action: input.waived ? "Dues waived" : "Payment recorded",
    module: "dues",
    recordId: record.id,
    next: JSON.stringify({
      period: record.period,
      amount: record.amountPaid,
      method: record.method,
    }),
  });
  // Paying is how a dormant member comes back: the automatic dormancy rule put
  // them out and only three covered months were missing, while a manual
  // deactivation is left alone until an Administrator reverses it by hand.
  //
  // The member record itself is written by the server inside the dues upsert
  // (`convex/data.ts`), which is what every other device reads. This mirrors the
  // new status into the local store so the page updates without waiting for the
  // sync round trip.
  const payingMember = membersStore.getSnapshot().find((m) => m.id === record.memberId);
  const duesPayments = getOrCreateCollectionStore<DuesPayment>("dues").getSnapshot();
  if (
    payingMember &&
    !record.waived &&
    record.amountPaid > 0 &&
    reactivatesOnPayment(payingMember, duesPayments, record.period)
  ) {
    membersStore.put({
      ...payingMember,
      membershipStatus: "active",
      updatedAt: Date.now(),
    });
  }
  // Every cash payment automatically gets an official receipt (waived
  // periods are excused, so nothing is issued for them).
  if (!record.waived && record.amountPaid > 0) {
    await issueDuesReceipt(record, actor);
  }
  return record;
}

export async function updateDuesPayment(
  id: string,
  patch: DuesPaymentPatch,
  actor: AuditActor,
): Promise<void> {
  const store = getOrCreateCollectionStore<DuesPayment>("dues");
  const existing = store.getSnapshot().find((r) => r.id === id);
  if (!existing) throw new Error("Payment not found");
  const next: DuesPayment = { ...existing, ...patch, updatedAt: Date.now() };
  if (next.waived) {
    next.amountPaid = 0;
    next.method = "Waived";
  }
  await upsertRecord("dues", next);
  store.put(next);
  await writeAudit({
    ...actorOf(actor),
    memberId: existing.memberId,
    action: "Payment corrected",
    module: "dues",
    recordId: id,
    previous: JSON.stringify({ amount: existing.amountPaid, method: existing.method }),
    next: JSON.stringify({ amount: next.amountPaid, method: next.method }),
  });

  // The official receipt follows the corrected payment.
  if (next.deletedAt === null) {
    const live = linkedReceipts("duesPaymentId", id).filter(
      (r) => r.deletedAt === null,
    );
    if (next.waived) {
      // A waived period is excused, so its receipt must not stay valid.
      for (const receipt of live) {
        if (receipt.status === "Valid") {
          await cancelReceipt(receipt.id, actor, "Payment corrected to waived");
        }
      }
    } else if (next.amountPaid > 0) {
      const valid = live.filter((r) => r.status === "Valid");
      if (valid.length === 0) {
        // Corrected from waived to paid: issue the receipt it never had.
        if (existing.waived === true) await issueDuesReceipt(next, actor);
      } else {
        for (const receipt of valid) {
          await correctDuesReceipt(receipt, next, actor);
        }
      }
    }
  }
}

export async function deleteDuesPayment(
  id: string,
  actor: AuditActor,
  reason?: string,
): Promise<void> {
  await softDeleteRecord<DuesPayment>(
    "dues",
    id,
    actor,
    "dues",
    "Payment deleted",
    reason,
  );
  for (const receipt of linkedReceipts("duesPaymentId", id)) {
    if (receipt.deletedAt === null) {
      await softDeleteRecord<Receipt>(
        "receipts",
        receipt.id,
        actor,
        "dues",
        "Receipt deleted with payment",
        reason,
      );
    }
  }
}

export async function restoreDuesPayment(id: string, actor: AuditActor): Promise<void> {
  await restoreRecord<DuesPayment>("dues", id, actor, "dues", "Payment restored");
  for (const receipt of linkedReceipts("duesPaymentId", id)) {
    if (receipt.deletedAt !== null) {
      await restoreRecord<Receipt>(
        "receipts",
        receipt.id,
        actor,
        "dues",
        "Receipt restored with payment",
      );
    }
  }
}

export async function purgeDuesPayment(id: string, actor: AuditActor): Promise<void> {
  await purgeRecord<DuesPayment>("dues", id, actor, "dues", "Payment permanently deleted");
  for (const receipt of linkedReceipts("duesPaymentId", id)) {
    await purgeRecord<Receipt>(
      "receipts",
      receipt.id,
      actor,
      "dues",
      "Receipt permanently deleted with payment",
    );
  }
}

/* ------------------------------------------------------------------ */
/* Class submissions                                                   */
/* ------------------------------------------------------------------ */

export interface Submission {
  id: string;
  className: string;
  period: string;
  memberCount: number;
  expected: number;
  actualCollected: number;
  submittedAmount: number;
  outstanding: number;
  notes: string;
  submittedBy: string;
  submittedAt: string;
  status: SubmissionStatus;
  reviewedBy: string | null;
  reviewedAt: number | null;
  rejectionReason: string | null;
  /**
   * Set when this submission tops up an earlier, already-accepted collection
   * (a late member's dues) instead of covering the whole period.
   */
  supplementOf?: string | null;
  /** Member whose late dues this supplement represents. */
  supplementMemberId?: string | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SubmissionInput {
  className: string;
  period: string;
  memberCount: number;
  expected: number;
  actualCollected: number;
  submittedAmount: number;
  outstanding: number;
  notes: string;
  submittedBy: string;
  submittedAt: string;
  supplementOf?: string | null;
  supplementMemberId?: string | null;
}

export async function createSubmission(
  input: SubmissionInput,
  actor: AuditActor,
): Promise<Submission> {
  const now = Date.now();
  // One collection per class and period: a second full submission would post
  // the same cash to income twice. A supplement (which carries `supplementOf`)
  // is the way to top up a period — and a rejected record is meant to be
  // re-submitted, so it does not block its replacement.
  if (!input.supplementOf) {
    const clash = getOrCreateCollectionStore<Submission>("submissions")
      .getSnapshot()
      .some(
        (s) =>
          s.deletedAt === null &&
          !s.supplementOf &&
          s.status !== "Rejected" &&
          s.className === input.className &&
          s.period === input.period,
      );
    if (clash) {
      throw new Error(
        `${input.className} Class · ${periodLabel(input.period)} already has a submission — finish or delete that one, or record the extra dues and submit a supplement.`,
      );
    }
  }
  const record: Submission = {
    id: genId(),
    ...input,
    status: "Draft",
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    supplementOf: input.supplementOf ?? null,
    supplementMemberId: input.supplementMemberId ?? null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  await upsertRecord("submissions", record);
  getOrCreateCollectionStore<Submission>("submissions").put(record);
  await writeAudit({
    ...actorOf(actor),
    action: "Submission created (draft)",
    module: "submissions",
    recordId: record.id,
    next: JSON.stringify({ className: record.className, period: record.period }),
  });
  return record;
}

export async function submitSubmission(id: string, actor: AuditActor): Promise<void> {
  const store = getOrCreateCollectionStore<Submission>("submissions");
  const existing = store.getSnapshot().find((r) => r.id === id);
  if (!existing) throw new Error("Submission not found");
  if (existing.status !== "Draft") throw new Error("Only draft submissions can be submitted");
  const next: Submission = {
    ...existing,
    status: "Submitted",
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    updatedAt: Date.now(),
  };
  await upsertRecord("submissions", next);
  store.put(next);
  await writeAudit({
    ...actorOf(actor),
    action: "Submission submitted for review",
    module: "submissions",
    recordId: id,
  });
}

/**
 * Post an accepted class collection into the treasury ledger, together with its
 * official Class Submission receipt.
 *
 * Shared by acceptance and by the repair action below, so both paths write the
 * identical income row and receipt — that is also what lets
 * `submissionIncomeRecorded` recognise an already-posted collection.
 */
async function postSubmissionCollection(
  submission: Submission,
  actor: AuditActor,
  options: { generateReceipt?: boolean } = {},
): Promise<Transaction> {
  const today = new Date().toISOString().slice(0, 10);
  const period = periodLabel(submission.period);
  const tx = await createTransaction(
    {
      type: "income",
      category: "Class Collections",
      amount: submission.submittedAmount,
      date: today,
      counterparty: submissionIncomeCounterparty(submission),
      recordedBy: officialName(actor),
      notes: `Class submission accepted — ${period}.`,
    },
    // The Class Submission receipt below is the official one for this
    // collection — don't also mint a generic Income receipt.
    { actor, generateReceipt: false },
  );
  if (options.generateReceipt ?? true) {
    await createReceipt(
      {
        type: "Class Submission",
        particulars: `Monthly class collection — ${submission.className} Class, ${period}`,
        amount: submission.submittedAmount,
        date: today,
        receivedBy: officialName(actor),
        reference: tx.reference,
        issuedBy: officialName(actor),
        className: submission.className,
        submissionId: submission.id,
        transactionId: tx.id,
      },
      actor,
    );
  }
  return tx;
}

/** Whether an accepted submission's collection is already income. */
export function submissionIncomeRecorded(
  submission: Pick<Submission, "id" | "className" | "period" | "supplementOf">,
): boolean {
  return submissionIncomeRecordedIn(
    submission,
    getOrCreateCollectionStore<Receipt>("receipts").getSnapshot(),
    transactionsStore.getSnapshot(),
  );
}

export async function acceptSubmission(
  id: string,
  actor: AuditActor,
  options?: { createIncome?: boolean; generateReceipt?: boolean },
): Promise<void> {
  const store = getOrCreateCollectionStore<Submission>("submissions");
  const existing = store.getSnapshot().find((r) => r.id === id);
  if (!existing) throw new Error("Submission not found");
  if (existing.status === "Accepted") throw new Error("Submission already accepted");
  if (existing.status === "Rejected") throw new Error("Rejected submissions must be re-submitted");
  const next: Submission = {
    ...existing,
    status: "Accepted",
    reviewedBy: officialName(actor),
    reviewedAt: Date.now(),
    rejectionReason: null,
    updatedAt: Date.now(),
  };
  await upsertRecord("submissions", next);
  store.put(next);
  // The collection is moved into the ledger BEFORE the audit entry is written:
  // an accepted submission must always reach income and the running balance,
  // and must never be lost to a logging failure.
  if (options?.createIncome ?? true) {
    await postSubmissionCollection(next, actor, {
      generateReceipt: options?.generateReceipt ?? true,
    });
  }
  await writeAudit({
    ...actorOf(actor),
    action: "Submission accepted",
    module: "submissions",
    recordId: id,
    next: JSON.stringify({
      className: next.className,
      period: next.period,
      amount: next.submittedAmount,
    }),
  });
}

/**
 * Post a class collection that is missing from the ledger — a submission that
 * was accepted before the ledger row existed, or accepted with income switched
 * off. Refuses to post twice.
 */
export async function recordSubmissionIncome(
  id: string,
  actor: AuditActor,
  options?: { generateReceipt?: boolean },
): Promise<void> {
  const store = getOrCreateCollectionStore<Submission>("submissions");
  const existing = store.getSnapshot().find((r) => r.id === id);
  if (!existing) throw new Error("Submission not found");
  if (existing.status !== "Accepted") {
    throw new Error("Only an accepted submission can be recorded as income");
  }
  if (submissionIncomeRecorded(existing)) {
    throw new Error("This collection is already in the income ledger");
  }
  await postSubmissionCollection(existing, actor, options);
  await writeAudit({
    ...actorOf(actor),
    action: "Class collection recorded as income",
    module: "treasury",
    recordId: id,
    next: JSON.stringify({
      className: existing.className,
      period: existing.period,
      amount: existing.submittedAmount,
    }),
  });
}

export interface LatePaymentSupplement {
  submission: Submission;
  /** The accepted collection this supplement tops up. */
  original: Submission;
  memberName: string;
}

/**
 * A late member's dues for a period that has already been accepted cannot be
 * folded into that collection: an accepted submission is a frozen snapshot and
 * there is no amend path. So the cash is queued as a supplement covering only
 * that member's delta, its note naming the record it belongs to, and it goes
 * through the same review/acceptance as any other submission.
 *
 * Returns null when there is nothing to do: the payment was waived or empty,
 * the period has no accepted collection yet (a normal submission covers it), or
 * a supplement for the same member and period is already awaiting review.
 */
export async function draftLatePaymentSupplement(
  payment: DuesPayment,
  actor: AuditActor,
): Promise<LatePaymentSupplement | null> {
  if (payment.deletedAt !== null || payment.waived || payment.amountPaid <= 0) {
    return null;
  }
  const member = membersStore
    .getSnapshot()
    .find((m) => m.id === payment.memberId);
  if (!member || !member.className) return null;
  // Outside the member's billing window there is nothing to top up: a payment
  // recorded for a month they are not billed for is a recording error, not a
  // late collection, and must not be pushed into the books automatically.
  if (!isBilledFor(payment.period, member)) return null;

  const submissions =
    getOrCreateCollectionStore<Submission>("submissions").getSnapshot();
  const original = submissions
    .filter(
      (s) =>
        s.deletedAt === null &&
        s.status === "Accepted" &&
        !s.supplementOf &&
        s.className === member.className &&
        s.period === payment.period,
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (!original) return null;

  // One open supplement per member and period is enough: a second instalment
  // drafts another only once the first has been accepted.
  const pending = submissions.some(
    (s) =>
      s.deletedAt === null &&
      s.supplementMemberId === member.id &&
      s.period === payment.period &&
      s.status !== "Accepted" &&
      s.status !== "Rejected",
  );
  if (pending) return null;

  const originalReceipt = getOrCreateCollectionStore<Receipt>(
    "receipts",
  )
    .getSnapshot()
    .find((r) => r.submissionId === original.id && r.deletedAt === null);
  const reference = originalReceipt
    ? `receipt ${originalReceipt.number}`
    : `submission ${original.id.slice(0, 6)}`;

  const submission = await createSubmission(
    {
      className: member.className,
      period: payment.period,
      memberCount: 1,
      expected: payment.amountDue,
      actualCollected: payment.amountPaid,
      submittedAmount: payment.amountPaid,
      outstanding: Math.max(0, payment.amountDue - payment.amountPaid),
      notes: `Supplement to ${periodLabel(payment.period)} collection — ${member.name} (late member) · original ${reference}`,
      submittedBy: officialName(actor),
      submittedAt: new Date().toISOString().slice(0, 10),
      supplementOf: original.id,
      supplementMemberId: member.id,
    },
    actor,
  );
  return { submission, original, memberName: member.name };
}

export async function rejectSubmission(
  id: string,
  actor: AuditActor,
  reason: string,
): Promise<void> {
  if (!reason.trim()) throw new Error("A rejection reason is required");
  const store = getOrCreateCollectionStore<Submission>("submissions");
  const existing = store.getSnapshot().find((r) => r.id === id);
  if (!existing) throw new Error("Submission not found");
  if (existing.status === "Rejected") throw new Error("Submission already rejected");
  const next: Submission = {
    ...existing,
    status: "Rejected",
    reviewedBy: officialName(actor),
    reviewedAt: Date.now(),
    rejectionReason: reason.trim(),
    updatedAt: Date.now(),
  };
  await upsertRecord("submissions", next);
  store.put(next);
  await writeAudit({
    ...actorOf(actor),
    action: "Submission rejected",
    module: "submissions",
    recordId: id,
    reason: reason.trim(),
  });
}

export async function deleteSubmission(
  id: string,
  actor: AuditActor,
  reason?: string,
): Promise<void> {
  const store = getOrCreateCollectionStore<Submission>("submissions");
  const existing = store.getSnapshot().find((r) => r.id === id);
  if (!existing) throw new Error("Submission not found");
  if (existing.status !== "Draft") {
    throw new Error("Only draft submissions can be deleted — use Reject for submitted records");
  }
  await softDeleteRecord<Submission>(
    "submissions",
    id,
    actor,
    "submissions",
    "Submission deleted",
    reason,
  );
}

export async function restoreSubmission(id: string, actor: AuditActor): Promise<void> {
  await restoreRecord<Submission>("submissions", id, actor, "submissions", "Submission restored");
}

export async function purgeSubmission(id: string, actor: AuditActor): Promise<void> {
  await purgeRecord<Submission>("submissions", id, actor, "submissions", "Submission permanently deleted");
}

/* ------------------------------------------------------------------ */
/* Budgets                                                             */
/* ------------------------------------------------------------------ */

export interface Budget {
  id: string;
  /** "2026" annual or "2026-03" monthly. */
  period: string;
  category: string;
  description: string;
  planned: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface BudgetInput {
  period: string;
  category: string;
  description: string;
  planned: number;
}

export async function createBudget(input: BudgetInput, actor: AuditActor): Promise<Budget> {
  const now = Date.now();
  const record: Budget = {
    id: genId(),
    ...input,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  await upsertRecord("budgets", record);
  getOrCreateCollectionStore<Budget>("budgets").put(record);
  await writeAudit({
    ...actorOf(actor),
    action: "Budget created",
    module: "budget",
    recordId: record.id,
    next: JSON.stringify({ period: record.period, category: record.category, planned: record.planned }),
  });
  return record;
}

export type BudgetPatch = Partial<Omit<BudgetInput, "period">>;

export async function updateBudget(
  id: string,
  patch: BudgetPatch,
  actor: AuditActor,
): Promise<void> {
  const store = getOrCreateCollectionStore<Budget>("budgets");
  const existing = store.getSnapshot().find((r) => r.id === id);
  if (!existing) throw new Error("Budget not found");
  const next: Budget = { ...existing, ...patch, updatedAt: Date.now() };
  await upsertRecord("budgets", next);
  store.put(next);
  await writeAudit({
    ...actorOf(actor),
    action: "Budget edited",
    module: "budget",
    recordId: id,
    previous: JSON.stringify({ planned: existing.planned, category: existing.category }),
    next: JSON.stringify({ planned: next.planned, category: next.category }),
  });
}

export async function deleteBudget(id: string, actor: AuditActor, reason?: string): Promise<void> {
  await softDeleteRecord<Budget>("budgets", id, actor, "budget", "Budget deleted", reason);
}

export async function restoreBudget(id: string, actor: AuditActor): Promise<void> {
  await restoreRecord<Budget>("budgets", id, actor, "budget", "Budget restored");
}

export async function purgeBudget(id: string, actor: AuditActor): Promise<void> {
  await purgeRecord<Budget>("budgets", id, actor, "budget", "Budget permanently deleted");
}

/* ------------------------------------------------------------------ */
/* Receipts                                                            */
/* ------------------------------------------------------------------ */

const VERIFY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function genVerificationCode(): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += VERIFY_ALPHABET[bytes[i] % VERIFY_ALPHABET.length];
  }
  return out;
}

export interface ReceiptInput {
  type: ReceiptType;
  particulars: string;
  amount: number;
  date: string;
  receivedBy: string;
  reference: string;
  issuedBy: string;
  memberName?: string;
  className?: string;
  transactionId?: string | null;
  submissionId?: string | null;
  duesPaymentId?: string | null;
}

export async function createReceipt(
  input: ReceiptInput,
  actor: AuditActor,
): Promise<Receipt> {
  const store = getOrCreateCollectionStore<Receipt>("receipts");
  const all = [...store.getSnapshot()];
  const seq = await nextSeq("rcp-seq");
  let number = `RCP-${String(seq).padStart(4, "0")}`;
  while (all.some((r) => r.number === number)) {
    const bump = await nextSeq("rcp-seq");
    number = `RCP-${String(bump).padStart(4, "0")}`;
  }
  let verificationCode = genVerificationCode();
  while (all.some((r) => r.verificationCode === verificationCode)) {
    verificationCode = genVerificationCode();
  }
  const now = Date.now();
  const record: Receipt = {
    id: genId(),
    number,
    verificationCode,
    ...input,
    status: "Valid",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  await upsertRecord("receipts", record);
  store.put(record);
  await writeAudit({
    ...actorOf(actor),
    action: "Receipt generated",
    module: "receipts",
    recordId: record.id,
    next: JSON.stringify({ number: record.number, amount: record.amount, type: record.type }),
  });
  return record;
}

export async function cancelReceipt(
  id: string,
  actor: AuditActor,
  reason?: string,
): Promise<void> {
  const store = getOrCreateCollectionStore<Receipt>("receipts");
  const existing = store.getSnapshot().find((r) => r.id === id);
  if (!existing) throw new Error("Receipt not found");
  if (existing.status === "Cancelled") throw new Error("Receipt already cancelled");
  const next: Receipt = { ...existing, status: "Cancelled", updatedAt: Date.now() };
  await upsertRecord("receipts", next);
  store.put(next);
  await writeAudit({
    ...actorOf(actor),
    action: "Receipt cancelled",
    module: "receipts",
    recordId: id,
    reason: reason ?? null,
  });
}

export async function deleteReceipt(id: string, actor: AuditActor, reason?: string): Promise<void> {
  await softDeleteRecord<Receipt>("receipts", id, actor, "receipts", "Receipt deleted", reason);
}

export async function restoreReceipt(id: string, actor: AuditActor): Promise<void> {
  await restoreRecord<Receipt>("receipts", id, actor, "receipts", "Receipt restored");
}

export async function purgeReceipt(id: string, actor: AuditActor): Promise<void> {
  await purgeRecord<Receipt>("receipts", id, actor, "receipts", "Receipt permanently deleted");
}

export async function findReceiptByCode(code: string): Promise<Receipt | null> {
  return (await convex.query(api.data.findReceiptByCode, { code })) as Receipt | null;
}

/* ------------------------------------------------------------------ */
/* Dues settings                                                       */
/* ------------------------------------------------------------------ */

export async function changeDuesAmount(
  newAmount: number,
  effectiveFrom: string,
  actor: AuditActor,
  reason: string,
): Promise<void> {
  const current = settingsCache;
  if (newAmount < 0) throw new Error("Dues amount cannot be negative");
  if (newAmount === current.monthlyDues) {
    throw new Error("The dues amount is already set to that value");
  }
  const change: DuesChangeRecord = {
    previousAmount: current.monthlyDues,
    newAmount,
    effectiveFrom,
    changedBy: officialName(actor),
    changedAt: Date.now(),
    reason: reason.trim() || "No reason given",
  };
  await saveSettings({
    monthlyDues: newAmount,
    duesHistory: [...current.duesHistory, change],
  });
  await writeAudit({
    ...actorOf(actor),
    action: "Monthly dues amount changed",
    module: "dues-settings",
    previous: String((current.monthlyDues / 100).toFixed(2)),
    next: String((newAmount / 100).toFixed(2)),
    reason: change.reason,
  });
}

/* ------------------------------------------------------------------ */
/* Record shapes (used by the generic collection store)                */
/* ------------------------------------------------------------------ */

export interface Receipt {
  id: string;
  number: string;
  verificationCode: string;
  type: ReceiptType;
  particulars: string;
  amount: number;
  /** ISO date. */
  date: string;
  receivedBy: string;
  reference: string;
  issuedBy: string;
  memberName?: string;
  className?: string;
  transactionId?: string | null;
  submissionId?: string | null;
  duesPaymentId?: string | null;
  status: "Valid" | "Cancelled";
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface AuditEntry {
  id: string;
  actorName: string;
  actorEmail: string | null;
  memberId: string | null;
  action: string;
  module: string;
  recordId?: string | null;
  previous?: string | null;
  next?: string | null;
  reason?: string | null;
  timestamp: number;
  /**
   * Present on push-delivery entries: the message that was sent and the
   * devices the push service refused, so the log can offer a resend.
   */
  delivery?: {
    source?: string;
    message?: { title: string; body: string; url: string };
    failures?: {
      endpoint: string;
      memberName?: string;
      device?: string;
      error?: string;
    }[];
    resend?: boolean;
  } | null;
}

export interface AuditActor {
  /** The short name used in the audit log, notices and delivery logs. */
  name: string;
  /** The full name kept on official papers; falls back to `name`. */
  fullName?: string | null;
  email?: string | null;
  memberId?: string | null;
}
