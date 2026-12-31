import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { CLEARABLE_COLLECTIONS, planClear, type ClearRow } from "./collectionLinks";
import {
  REACTIVATION_PAY_COUNT,
  consecutiveRecordedPeriods,
  duesAmountForPeriod,
  loadDuesPayments,
  loadMembers,
  loadSettings,
  periodLabel,
  type DuesPaymentRecord,
  type MemberRecord,
} from "./duesCore";
import {
  EDIT_MODULES,
  canEditCollection,
  canReadCollection,
  filterReadableRows,
  getUserAuthz,
  isOrgRole,
  readScopeFor,
  redactMemberForClassMember,
  requireCanEdit,
  requireCanDelete,
  requireAdmin,
  validateAmount,
  validateClassName,
  validateMembershipStatus,
  validateRole,
  validateSubmissionTransition,
  enforceRecordClassScope,
  actorDisplayName,
  type Ctx,
  type UserAuthz,
} from "./authz";

/**
 * Cross-device data layer for Steward — hardened.
 *
 * Every mutation enforces:
 *   1. Authentication (getAuthUserId)
 *   2. Role-based authorization (requireCanEdit / requireCanDelete)
 *   3. Class scope resolved from server state, not from client fields
 *   4. Input validation for financial amounts and key fields
 *   5. Submission state-machine validation
 *
 * Reads are authorized too: `list`, `getSettings` and `getFileUrl` resolve the
 * caller's role on the server and return only what that role may see. A direct
 * API call with any collection name cannot expose data the UI would hide.
 */

/** Newest audit entries shipped to the client (the log is append-only). */
const AUDIT_READ_LIMIT = 1000;

/** Roles allowed to see the dues-change history inside the settings record. */
const SETTINGS_HISTORY_ROLES = new Set([
  "admin",
  "youth-president",
  "finance-head",
]);

const DATA_COLLECTIONS = CLEARABLE_COLLECTIONS;

/** A dues period key, YYYY-MM. */
const PERIOD_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Erase the files attached to transactions that are about to be removed.
 *
 * A record's attachment lives in Convex file storage under its own id; deleting
 * only the row would strand the blob forever. Missing blobs are tolerated — the
 * record is going regardless, so a storage hiccup must not fail the wipe.
 */
async function eraseTransactionAttachments(
  ctx: MutationCtx,
  rows: readonly { value: unknown }[],
): Promise<void> {
  for (const row of rows) {
    const value = row.value as Record<string, unknown> | null;
    const attachment = value?.receipt as Record<string, unknown> | null | undefined;
    const storageId = attachment?.storageId;
    if (typeof storageId !== "string" || !storageId) continue;
    try {
      await ctx.storage.delete(storageId);
    } catch (error) {
      console.error("[steward] data: attachment delete failed:", error);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Queries                                                             */
/* ------------------------------------------------------------------ */

/**
 * All records in a collection the caller is allowed to read.
 *
 * Authorization is enforced HERE, on the server:
 *   - signed-out callers are rejected,
 *   - a role that may not read the collection gets an empty list,
 *   - class-scoped roles (Class Leader, Member) get only their own class,
 *   - a plain Member additionally gets a redacted member projection,
 *   - soft-deleted rows are withheld from class-scoped callers (the recycle bin
 *     is an Administrator/Auditor view).
 *
 * The optional `className` argument can only narrow this scope; it can never
 * widen it, because client input is never trusted for authorization.
 */
export const list = query({
  args: {
    collection: v.string(),
    className: v.optional(v.string()),
  },
  handler: async (ctx, { collection, className }) => {
    // Throws when the caller is not signed in.
    const authz = await getUserAuthz(ctx);
    if (!canReadCollection(authz.role, collection)) return [];

    // The audit trail is append-only and unbounded. Reading the whole
    // collection before slicing it would eventually exhaust Convex's
    // per-query document limit and break the Audit Log page, so only the
    // newest window the UI can show is fetched at all (the index is ordered
    // by creation time, and audit rows are appended).
    const rows =
      collection === "audit"
        ? await ctx.db
            .query("records")
            .withIndex("by_collection", (q) => q.eq("collection", collection))
            .order("desc")
            .take(AUDIT_READ_LIMIT)
        : await ctx.db
            .query("records")
            .withIndex("by_collection", (q) => q.eq("collection", collection))
            .collect();

    const scope = readScopeFor(authz);

    // Dues carry no class of their own — index the members so a class-scoped
    // caller is matched through the member the payment belongs to.
    let memberClassById: Map<string, string> | undefined;
    if (collection === "dues" && scope.kind === "class") {
      const members = await ctx.db
        .query("records")
        .withIndex("by_collection", (q) => q.eq("collection", "members"))
        .collect();
      memberClassById = new Map();
      for (const row of members) {
        const v = row.value as Record<string, unknown>;
        if (typeof v.id === "string" && typeof v.className === "string") {
          memberClassById.set(v.id, v.className);
        }
      }
    }

    let values = filterReadableRows(collection, rows, scope, memberClassById);

    // A plain Member only needs class-mates' names for the dues view — plus
    // their own account link, which is how the client resolves their role.
    if (authz.role === "ordinary" && collection === "members") {
      values = values.map((v) => redactMemberForClassMember(v, authz.email));
    }

    // Append-only and unbounded: send the newest slice so an Administrator's
    // first load never scales with the length of the audit history.
    if (collection === "audit") {
      values = [...values]
        .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0))
        .slice(0, AUDIT_READ_LIMIT);
    }

    if (className) {
      values = values.filter((v) => {
        if (collection === "members" || collection === "submissions") {
          return v.className === className;
        }
        return true;
      });
    }

    // Record payloads are schemaless (`v.any()` in the records table), so the
    // caller casts to the shape it expects.
    return values as unknown[];
  },
});

/**
 * The single settings record, or null if none saved yet.
 *
 * Settings hold the monthly dues amount and payment instructions, which every
 * signed-in user needs for the dues view, so they stay readable — but the
 * dues-change history is withheld unless the role may manage dues settings.
 */
export const getSettings = query({
  args: {},
  handler: async (ctx) => {
    // Throws when the caller is not signed in.
    const authz = await getUserAuthz(ctx);
    const row = await ctx.db
      .query("records")
      .withIndex("by_collection_id", (q) =>
        q.eq("collection", "settings").eq("id", "main"),
      )
      .first();
    const value = (row?.value ?? null) as Record<string, unknown> | null;
    if (!value) return null;
    if (SETTINGS_HISTORY_ROLES.has(authz.role)) return value;
    return { ...value, duesHistory: [] };
  },
});

/**
 * Public receipt verification — returns ONLY verification status, NOT
 * the full receipt details.  Financial data must not leak to
 * unauthenticated visitors.
 */
export const findReceiptByCode = query({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const needle = code.trim().toUpperCase();
    const rows = await ctx.db
      .query("records")
      .withIndex("by_collection", (q) => q.eq("collection", "receipts"))
      .collect();
    for (const row of rows) {
      const r = row.value as Record<string, unknown>;
      if (
        typeof r.verificationCode === "string" &&
        r.verificationCode.toUpperCase() === needle &&
        r.deletedAt === null
      ) {
        // Return ONLY the data needed for public verification — not the
        // full receipt with amounts, counterparty, etc.
        return {
          status: "Valid",
          type: r.type ?? null,
          ministryName: r.ministryName ?? "Gethsemane Youth Ministry",
          verificationCode: r.verificationCode,
        } as Record<string, unknown>;
      }
    }
    return null;
  },
});

/**
 * Signed URL for a stored receipt attachment.
 *
 * Receipt attachments belong to ledger records, so only roles with ledger
 * (or audit) reach can resolve one.
 */
export const getFileUrl = query({
  args: { storageId: v.string() },
  handler: async (ctx, { storageId }) => {
    const authz = await getUserAuthz(ctx);
    if (!isOrgRole(authz.role)) return null;
    return await ctx.storage.getUrl(storageId);
  },
});

/* ------------------------------------------------------------------ */
/* Mutations — hardened                                                */
/* ------------------------------------------------------------------ */

/**
 * The receipt a dues payment issues, written by someone who may record dues but
 * holds no `receipts` module of their own.
 *
 * Every cash payment is receipted (see createDuesPayment on the client), so
 * denying the receipt denies the payment: a Class Leader could take a member's
 * dues and then fail to save them. What this allows is exactly that receipt and
 * nothing more — a fresh insert, bound to a dues record that already exists
 * server-side (so the class comes from the member, never the client), for the
 * same amount, with no ledger or submission linkage. Edits to an existing
 * receipt stay with the receipts module.
 */
export async function isDuesReceiptForDuesEditor(
  ctx: Ctx,
  authz: UserAuthz,
  id: string,
  value: unknown,
): Promise<boolean> {
  if (typeof value !== "object" || value === null) return false;
  const receipt = value as Record<string, unknown>;
  if (receipt.transactionId != null || receipt.submissionId != null) {
    return false;
  }
  const paymentId = receipt.duesPaymentId;
  if (typeof paymentId !== "string" || !paymentId) return false;

  const existing = await ctx.db
    .query("records")
    .withIndex("by_collection_id", (q) =>
      q.eq("collection", "receipts").eq("id", id),
    )
    .first();
  const before = existing
    ? (existing.value as Record<string, unknown>)
    : null;

  const payment = await ctx.db
    .query("records")
    .withIndex("by_collection_id", (q) =>
      q.eq("collection", "dues").eq("id", paymentId),
    )
    .first();
  if (!payment) return false;
  const dues = payment.value as Record<string, unknown>;
  const paymentActive = dues.deletedAt == null && dues.waived !== true;

  if (before) {
    // Only the receipt this payment already issued may change.
    if (before.duesPaymentId !== paymentId) return false;
    // What identifies the receipt and its period never changes.
    for (const field of [
      "type",
      "number",
      "verificationCode",
      "reference",
    ]) {
      if (before[field] !== receipt[field]) return false;
    }
    if (paymentActive) {
      // A corrected payment may move the receipt's amount and date, but only
      // to the values now recorded on the payment itself.
      if (receipt.amount !== dues.amountPaid) return false;
      if (
        typeof dues.paidAt === "string" &&
        dues.paidAt &&
        receipt.date !== dues.paidAt
      ) {
        return false;
      }
    } else {
      // Waived or deleted payment: follow only the cancellation or soft
      // delete/restore, keeping the money figures as issued.
      for (const field of ["amount", "date"]) {
        if (before[field] !== receipt[field]) return false;
      }
    }
  } else {
    // A fresh receipt: exactly the one a cash dues payment produces.
    if (!paymentActive) return false;
    if (receipt.type !== "Monthly Dues") return false;
    if (
      typeof receipt.amount !== "number" ||
      !Number.isFinite(receipt.amount) ||
      receipt.amount <= 0
    ) {
      return false;
    }
    if (dues.amountPaid !== receipt.amount) return false;
  }

  const memberId = dues.memberId;
  if (typeof memberId !== "string" || !memberId) return false;
  const member = await ctx.db
    .query("records")
    .withIndex("by_collection_id", (q) =>
      q.eq("collection", "members").eq("id", memberId),
    )
    .first();
  if (!member) return false;
  const className = (member.value as Record<string, unknown>).className;
  if (typeof className !== "string" || !className) return false;

  // A stated class must be the member's real class, and a class-scoped caller
  // may only receipt their own class.
  if (
    typeof receipt.className === "string" &&
    receipt.className &&
    receipt.className !== className
  ) {
    return false;
  }
  if (authz.role === "ordinary") {
    // A Member may only receipt the payment they recorded for themselves.
    const own = await linkedMemberFor(ctx, authz);
    if (!own || own.id !== memberId) return false;
  } else if (authz.classScope && authz.classScope !== className) {
    return false;
  }
  return true;
}

/**
 * The member record the signed-in account owns, if an Administrator linked one.
 *
 * A plain Member's own identity is the only record they may write, and it is
 * always resolved here from the account email — never from the request body.
 */
async function linkedMemberFor(
  ctx: Ctx,
  authz: UserAuthz,
): Promise<Record<string, unknown> | null> {
  const email = authz.email?.trim().toLowerCase();
  if (!email) return null;
  const members = await ctx.db
    .query("records")
    .withIndex("by_collection", (q) => q.eq("collection", "members"))
    .collect();
  for (const row of members) {
    const value = row.value as Record<string, unknown>;
    const linked = value.accountLinkedEmail;
    if (typeof linked === "string" && linked.trim().toLowerCase() === email) {
      return value;
    }
  }
  return null;
}

/**
 * A plain Member recording their OWN dues payment.
 *
 * Members now report their own dues; the Class Leader still collects and can
 * override anything recorded here. What this allows is one insert, for the
 * caller's own linked member record, for a past or current period they are
 * actually billed for, with a real amount and no waiver (excusing a member is a
 * ministry decision, not a self-service one). Existing rows are never
 * editable — a correction stays with the Class Leader or finance team.
 *
 * Returns the member record so the caller can stamp `recordedBy` with the
 * member's own name instead of trusting the request. A `blocked` result means
 * the attempt was understood but refused for a reason worth showing the member;
 * `null` means it is not a self-payment at all and the normal role check
 * should decide.
 */
type SelfDuesResult =
  | { member: Record<string, unknown> }
  | { blocked: string };

async function selfDuesPaymentMember(
  ctx: Ctx,
  authz: UserAuthz,
  id: string,
  value: unknown,
): Promise<SelfDuesResult | null> {
  if (authz.role !== "ordinary") return null;
  if (typeof value !== "object" || value === null) return null;
  const payment = value as Record<string, unknown>;

  if (payment.waived === true) return null;
  if (payment.deletedAt !== null && payment.deletedAt !== undefined) {
    return null;
  }
  const amount = payment.amountPaid;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
    return null;
  }

  const period = payment.period;
  if (typeof period !== "string" || !PERIOD_KEY.test(period)) return null;
  const now = new Date();
  const current = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  if (period > current) return null;

  const member = await linkedMemberFor(ctx, authz);
  if (!member) return null;
  if (payment.memberId !== member.id) return null;
  // Never bill a month before the member's own first period.
  const start = member.duesStartPeriod;
  if (typeof start === "string" && start && period < start) return null;

  // The amount is derived here, never trusted from the browser: a member can
  // report what they paid, not invent what they owed.
  const due = duesAmountForPeriod(await loadSettings(ctx), period);
  if (!(due > 0)) {
    return {
      blocked:
        "Monthly dues have not been set up yet — ask an Administrator to set the amount before recording a payment.",
    };
  }
  if (payment.amountDue !== due) return null;
  if (amount > due) {
    return { blocked: "A payment cannot be more than the monthly dues owed." };
  }

  // A month whose class collection has already been accepted is a frozen
  // snapshot. Cash for it can only enter the books through a supplemental
  // submission, which a Class Leader records — so the member is pointed there
  // instead of the payment being recorded where no submission would see it.
  const className = member.className;
  if (typeof className === "string" && className) {
    const submissions = await ctx.db
      .query("records")
      .withIndex("by_collection", (q) => q.eq("collection", "submissions"))
      .collect();
    const closed = submissions.some((row) => {
      const submission = row.value as Record<string, unknown>;
      return (
        (submission.deletedAt === null || submission.deletedAt === undefined) &&
        submission.status === "Accepted" &&
        !submission.supplementOf &&
        submission.className === className &&
        submission.period === period
      );
    });
    if (closed) {
      return {
        blocked: `${periodLabel(period)} has already been submitted for ${className} Class — ask your Class Leader to record this payment so it can be added as a supplement.`,
      };
    }
  }

  // Insert only — no rewriting an existing payment.
  const existing = await ctx.db
    .query("records")
    .withIndex("by_collection_id", (q) =>
      q.eq("collection", "dues").eq("id", id),
    )
    .first();
  return existing === null ? { member } : null;
}

/** Audit actions a Member's own dues payment writes (see createDuesPayment). */
const SELF_AUDIT_ACTIONS = new Set(["Payment recorded", "Receipt generated"]);

/**
 * The audit trail entry a Member's own dues payment writes.
 *
 * A plain Member may not log arbitrary audit entries. What they may log is the
 * record of their own payment and the receipt it issued: the action must be one
 * of those two, the actor email must be their own, it must be a fresh insert,
 * and the record it names must be a dues payment belonging to their own member
 * record (or the receipt issued for that payment).
 */
async function isSelfDuesAuditEntry(
  ctx: Ctx,
  authz: UserAuthz,
  id: string,
  value: unknown,
): Promise<boolean> {
  if (authz.role !== "ordinary") return false;
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  if (typeof entry.action !== "string" || !SELF_AUDIT_ACTIONS.has(entry.action)) {
    return false;
  }
  if (entry.module !== "dues" && entry.module !== "receipts") return false;

  const email = authz.email?.trim().toLowerCase();
  const actorEmail =
    typeof entry.actorEmail === "string"
      ? entry.actorEmail.trim().toLowerCase()
      : "";
  if (!email || actorEmail !== email) return false;

  const member = await linkedMemberFor(ctx, authz);
  if (!member) return false;

  const recordId = entry.recordId;
  if (typeof recordId !== "string" || !recordId) return false;

  const existing = await ctx.db
    .query("records")
    .withIndex("by_collection_id", (q) =>
      q.eq("collection", "audit").eq("id", id),
    )
    .first();
  if (existing) return false;

  if (entry.action === "Payment recorded") {
    const payment = await ctx.db
      .query("records")
      .withIndex("by_collection_id", (q) =>
        q.eq("collection", "dues").eq("id", recordId),
      )
      .first();
    if (!payment) return false;
    return (payment.value as Record<string, unknown>).memberId === member.id;
  }

  const receipt = await ctx.db
    .query("records")
    .withIndex("by_collection_id", (q) =>
      q.eq("collection", "receipts").eq("id", recordId),
    )
    .first();
  if (!receipt) return false;
  const duesPaymentId = (receipt.value as Record<string, unknown>).duesPaymentId;
  if (typeof duesPaymentId !== "string" || !duesPaymentId) return false;
  const payment = await ctx.db
    .query("records")
    .withIndex("by_collection_id", (q) =>
      q.eq("collection", "dues").eq("id", duesPaymentId),
    )
    .first();
  return (
    !!payment &&
    (payment.value as Record<string, unknown>).memberId === member.id
  );
}

/**
 * Bring a dormant member back once enough consecutive dues periods are covered.
 *
 * The automatic dormancy rule (`duesMaintenance.ts`) takes a member out after
 * three whole months with no record, so the server puts them back once a
 * payment leaves three consecutive periods covered, counting back from the
 * period being paid. Doing it here — not only in the client that recorded the
 * payment — means a stale browser, a second device, a correction or an import
 * all produce the same member record. A manual deactivation always wins
 * (`membershipStatusManual`), a member in the recycle bin is never touched, and
 * a waiver or a zero-amount row is not a payment and cannot trigger it.
 */
async function reactivateCoveredMember(
  ctx: MutationCtx,
  authz: UserAuthz,
  value: unknown,
  member: MemberRecord,
  payments: DuesPaymentRecord[],
): Promise<boolean> {
  if (typeof value !== "object" || value === null) return false;
  const payment = value as Record<string, unknown>;
  if (payment.deletedAt != null) return false;
  if (payment.waived === true) return false;
  const amount = payment.amountPaid;
  if (typeof amount !== "number" || !(amount > 0)) return false;

  const period = payment.period;
  if (typeof period !== "string" || !PERIOD_KEY.test(period)) return false;
  if (member.deletedAt) return false;
  if (member.membershipStatus !== "inactive") return false;
  if (member.membershipStatusManual) return false;

  const memberId = member.id;
  if (!memberId) return false;

  const covered = consecutiveRecordedPeriods(member, payments, period, {
    maxPeriods: REACTIVATION_PAY_COUNT,
  });
  if (covered.length < REACTIVATION_PAY_COUNT) return false;

  const row = await ctx.db
    .query("records")
    .withIndex("by_collection_id", (q) =>
      q.eq("collection", "members").eq("id", memberId),
    )
    .first();
  if (!row) return false;

  const now = Date.now();
  const memberValue = (row.value ?? {}) as Record<string, unknown>;
  await ctx.db.patch(row._id, {
    value: {
      ...memberValue,
      membershipStatus: "active",
      updatedAt: now,
    },
  });

  const auditId = `audit-reactivate-${memberId}-${now}`;
  await ctx.db.insert("records", {
    collection: "audit",
    id: auditId,
    value: {
      id: auditId,
      action: "Member reactivated by dues payments",
      module: "members",
      actorName: actorDisplayName(authz),
      actorEmail: authz.email ?? null,
      memberId,
      recordId: memberId,
      timestamp: now,
      previous: "inactive",
      next: "active",
      reason: `Dues recorded for ${REACTIVATION_PAY_COUNT} consecutive periods (${[...covered]
        .reverse()
        .map(periodLabel)
        .join(", ")}).`,
    },
  });
  return true;
}

async function reactivateAfterDuesPayment(
  ctx: MutationCtx,
  authz: UserAuthz,
  value: unknown,
): Promise<void> {
  if (typeof value !== "object" || value === null) return;
  const memberId = (value as Record<string, unknown>).memberId;
  if (typeof memberId !== "string" || !memberId) return;

  const member = (await loadMembers(ctx)).find((m) => m.id === memberId);
  if (!member) return;

  await reactivateCoveredMember(
    ctx,
    authz,
    value,
    member,
    await loadDuesPayments(ctx),
  );
}

/**
 * Insert or replace a single record (upsert by collection + app id).
 *
 * Security checks:
 *   1. Authentication required
 *   2. Role must allow editing this collection
 *   3. Class-scope enforced for class-scoped collections
 *   4. Submission status transitions validated
 *   5. Financial amounts validated
 *   6. Role / status fields validated against allowed values
 */
export const upsert = mutation({
  args: {
    collection: v.string(),
    id: v.string(),
    value: v.any(),
  },
  handler: async (ctx, { collection, id, value }) => {
    // ── 1. Auth + role check ──
    const authz = await getUserAuthz(ctx);
    let selfDuesMember: Record<string, unknown> | null = null;
    if (!canEditCollection(authz, collection)) {
      // Two narrow exceptions, both for the dues workflow:
      //   - whoever may record dues writes the receipt that payment issued
      //     (see isDuesReceiptForDuesEditor);
      //   - a Member records their own dues payment (selfDuesPaymentMember)
      //     and the two audit entries it writes (isSelfDuesAuditEntry).
      const mayWriteDues =
        canEditCollection(authz, "dues") || authz.role === "ordinary";
      const duesReceipt =
        collection === "receipts" &&
        mayWriteDues &&
        (await isDuesReceiptForDuesEditor(ctx, authz, id, value));
      if (collection === "dues") {
        const self = await selfDuesPaymentMember(ctx, authz, id, value);
        if (self && "member" in self) selfDuesMember = self.member;
        else if (self && "blocked" in self) {
          throw new ConvexError(self.blocked);
        }
      }
      const selfAudit =
        collection === "audit" &&
        (await isSelfDuesAuditEntry(ctx, authz, id, value));
      if (!duesReceipt && !selfDuesMember && !selfAudit) {
        // Throws the standard "your role may not modify <collection>" error.
        await requireCanEdit(ctx, collection, authz);
      }
      if (selfDuesMember && typeof value === "object" && value !== null) {
        // The payment is attributed to the member, not to whatever name the
        // browser claimed.
        value = {
          ...(value as Record<string, unknown>),
          // A stamped payment carries the whole name: it is printed on the
          // official receipt the payment issues.
          recordedBy:
            (typeof selfDuesMember.name === "string"
              ? selfDuesMember.name.trim()
              : "") ||
            (authz.name ?? "").trim() ||
            "Member",
        };
      }
    }

    // Fetched once — used by the scope check, the state machine, and the write.
    const existing = await ctx.db
      .query("records")
      .withIndex("by_collection_id", (q) =>
        q.eq("collection", collection).eq("id", id),
      )
      .first();

    // ── 2. Class-scope enforcement ──
    if (typeof value === "object" && value !== null) {
      // The incoming record's class is resolved from server state…
      await enforceRecordClassScope(
        ctx,
        authz,
        collection,
        value as Record<string, unknown>,
      );
      // …and so is the class of the record being replaced, so a class-scoped
      // user cannot take over a record that belongs to another class.
      if (
        existing &&
        typeof existing.value === "object" &&
        existing.value !== null
      ) {
        await enforceRecordClassScope(
          ctx,
          authz,
          collection,
          existing.value as Record<string, unknown>,
        );
      }
    }

    // ── 3. Submission state-machine validation ──
    if (collection === "submissions" && typeof value === "object" && value !== null) {
      const v = value as Record<string, unknown>;
      if (typeof v.status === "string") {
        // The current status lives on the record this write replaces.
        if (existing) {
          const existingValue = existing.value as Record<string, unknown>;
          const currentStatus = existingValue.status as string;
          validateSubmissionTransition(currentStatus, v.status, authz);

          // If accepting, require a rejection reason when rejecting
          if (v.status === "Rejected" && (!v.rejectionReason || !(v.rejectionReason as string).trim())) {
            throw new ConvexError("A rejection reason is required.");
          }
        }
      }
    }

    // ── 4. Financial amount validation ──
    if (typeof value === "object" && value !== null) {
      const v = value as Record<string, unknown>;
      if (collection === "transactions") {
        if (typeof v.amount === "number") validateAmount(v.amount, "Amount");
      }
      if (collection === "dues") {
        if (typeof v.amountPaid === "number") validateAmount(v.amountPaid, "Amount paid");
        if (typeof v.amountDue === "number") validateAmount(v.amountDue, "Amount due");
      }
      if (collection === "submissions") {
        if (typeof v.submittedAmount === "number") validateAmount(v.submittedAmount, "Submitted amount");
        if (typeof v.actualCollected === "number") validateAmount(v.actualCollected, "Actual collected");
        if (typeof v.expected === "number") validateAmount(v.expected, "Expected");
      }
      if (collection === "budgets") {
        if (typeof v.planned === "number") validateAmount(v.planned, "Budget amount");
      }
    }

    // ── 5. Field validation for member records ──
    if (collection === "members" && typeof value === "object" && value !== null) {
      const v = value as Record<string, unknown>;
      if (typeof v.leadershipPosition === "string" && v.leadershipPosition) {
        validateRole(v.leadershipPosition);
      }
      if (typeof v.membershipStatus === "string") {
        validateMembershipStatus(v.membershipStatus);
      }
      if (typeof v.className === "string" && v.className) {
        validateClassName(v.className);
      }
      // Account linking is an Administrator-only operation.
      // Only the admin can link a login account to a member record
      // (or unlink it).  This prevents privilege escalation where a
      // non-admin links their own account to a privileged member.
      if (
        "accountLinkedEmail" in v &&
        v.accountLinkedEmail !== undefined
      ) {
        // Only a change of link is refused for everyone but the Administrator: a
        // role that may edit members (the Youth President) still has to save a
        // record whose login identity is already in place.
        const normalizeLink = (raw: unknown) =>
          typeof raw === "string" && raw.trim()
            ? raw.trim().toLowerCase()
            : null;
        const before = existing
          ? normalizeLink(
              (existing.value as Record<string, unknown>).accountLinkedEmail,
            )
          : null;
        const after = normalizeLink(v.accountLinkedEmail);
        if (before !== after && authz.role !== "admin") {
          throw new ConvexError(
            "Only Administrators can link or unlink login accounts.",
          );
        }
      }
    }

    // ── 6. Execute ──
    if (existing) {
      await ctx.db.patch(existing._id, { value });
    } else {
      await ctx.db.insert("records", { collection, id, value });
    }

    // ── 7. A covered streak brings a dormant member back ──
    if (collection === "dues") {
      await reactivateAfterDuesPayment(ctx, authz, value);
    }
  },
});

/**
 * Batch upsert records under the user's auth context.
 * Used by DataBridge for batch record imports.
 *
 * Security: role must allow editing the collection.  The user must have
 * members-edit permission (admin or class-leader).
 *
 * Imported dues get the same reactivation rule as a single payment, judged
 * after the whole batch is written so one import that covers several periods
 * brings a dormant member back exactly like entering those months by hand.
 */
export const batchUpsert = mutation({
  args: {
    collection: v.string(),
    records: v.array(
      v.object({
        id: v.string(),
        value: v.any(),
      }),
    ),
  },
  handler: async (ctx, { collection, records }) => {
    // ── Auth + role check ──
    const authz = await requireCanEdit(ctx, collection);

    let upserted = 0;
    /** Dues rows written by this batch, in order, for the reactivation pass. */
    const duesValues: unknown[] = [];
    for (const rec of records) {
      const existing = await ctx.db
        .query("records")
        .withIndex("by_collection_id", (q) =>
          q.eq("collection", collection).eq("id", rec.id),
        )
        .first();

      // ── Class-scope enforcement per record (class always server-resolved) ──
      if (typeof rec.value === "object" && rec.value !== null) {
        await enforceRecordClassScope(
          ctx,
          authz,
          collection,
          rec.value as Record<string, unknown>,
        );
        if (
          existing &&
          typeof existing.value === "object" &&
          existing.value !== null
        ) {
          await enforceRecordClassScope(
            ctx,
            authz,
            collection,
            existing.value as Record<string, unknown>,
          );
        }
      }

      if (existing) {
        await ctx.db.patch(existing._id, {
          value: rec.value,
        });
      } else {
        await ctx.db.insert("records", {
          collection,
          id: rec.id,
          value: rec.value,
        });
      }
      if (collection === "dues") duesValues.push(rec.value);
      upserted++;
    }

    // ── A covered streak brings a dormant member back ──
    // Read once, after the writes: the streak is judged against the finished
    // batch (a bulk import is not charged a full members/dues scan per row),
    // and a member is reactivated at most once even when several of their
    // periods arrive together.
    if (collection === "dues" && duesValues.length > 0) {
      const members = await loadMembers(ctx);
      const payments = await loadDuesPayments(ctx);
      const done = new Set<string>();
      for (const value of duesValues) {
        if (typeof value !== "object" || value === null) continue;
        const memberId = (value as Record<string, unknown>).memberId;
        if (typeof memberId !== "string" || !memberId) continue;
        if (done.has(memberId)) continue;
        const member = members.find((m) => m.id === memberId);
        if (!member) continue;
        if (
          await reactivateCoveredMember(ctx, authz, value, member, payments)
        ) {
          done.add(memberId);
          // The in-memory copy mirrors the write so the guard holds even if
          // this member has more rows further along the batch.
          member.membershipStatus = "active";
        }
      }
    }
    return { upserted };
  },
});

/**
 * Permanently remove a single record.
 *
 * Security: role must allow deleting from this collection.
 * Admin-only for members; admin/finance-head/treasurer for financial records.
 */
export const remove = mutation({
  args: { collection: v.string(), id: v.string() },
  handler: async (ctx, { collection, id }) => {
    // ── Auth + role check (uses delete permissions, stricter than edit) ──
    const authz = await requireCanDelete(ctx, collection);

    const existing = await ctx.db
      .query("records")
      .withIndex("by_collection_id", (q) =>
        q.eq("collection", collection).eq("id", id),
      )
      .first();
    if (existing) {
      // ── Class-scope enforcement for deletion (class resolved server-side) ──
      if (typeof existing.value === "object" && existing.value !== null) {
        await enforceRecordClassScope(
          ctx,
          authz,
          collection,
          existing.value as Record<string, unknown>,
        );
      }
      await ctx.db.delete(existing._id);
    }
  },
});

/**
 * Atomically increment a sequence counter and return the new value.
 *
 * Security: authenticated users who can edit the relevant module may
 * increment counters.  Sequence names follow the pattern
 * "tx-income", "tx-expense", "rcp-seq", "member-seq-XX".
 */
export const nextSequence = mutation({
  args: { name: v.string() },
  handler: async (ctx, { name }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError("You must be signed in to mint numbers.");
    }

    // Map sequence name to the module it belongs to
    let module = "";
    if (name.startsWith("tx-income") || name.startsWith("tx-expense")) {
      module = "treasury";
    } else if (name.startsWith("receipt") || name.startsWith("rcp-seq")) {
      // "rcp-seq" is the counter the client actually uses (see createReceipt in
      // src/lib/db.ts); without it the call fell through to the admin-only
      // branch and a Treasurer/Finance Head could not mint a receipt number.
      // A Class Leader recording dues cash issues that receipt too, so the
      // dues module counts below — numbers only, no record access.
      module = "receipts";
    } else if (name.startsWith("member-seq")) {
      module = "members";
    } else {
      // Unknown sequence — only admin may touch it
      await requireAdmin(ctx);
    }

    // Verify the caller can edit the relevant module
    if (module) {
      const authz = await getUserAuthz(ctx);
      const allowed = EDIT_MODULES[authz.role] ?? [];
      // Every dues payment is receipted, so whoever may take dues cash may
      // also mint receipt numbers — otherwise a Class Leader's payment saves
      // and then fails on the receipt. A plain Member recording their own dues
      // needs the same ability, but only for the dues receipt counter.
      const mayMintReceiptNumber =
        module === "receipts" &&
        (allowed.includes("dues") ||
          (authz.role === "ordinary" && name === "rcp-seq"));
      if (!allowed.includes(module) && !mayMintReceiptNumber) {
        throw new ConvexError(
          `Your role (${authz.role}) does not have permission to generate ${module} sequence numbers.`,
        );
      }
    }

    const counter = await ctx.db
      .query("counters")
      .withIndex("by_name", (q) => q.eq("name", name))
      .first();
    const next = (counter?.value ?? 0) + 1;
    if (counter) {
      await ctx.db.patch(counter._id, { value: next });
    } else {
      await ctx.db.insert("counters", { name, value: next });
    }
    return next;
  },
});

/**
 * Seed a sequence counter (used when migrating existing local data).
 *
 * Security: Administrator only.  Manipulating sequence numbers can
 * create duplicate financial references.
 */
export const setSequence = mutation({
  args: { name: v.string(), value: v.number() },
  handler: async (ctx, { name, value }) => {
    await requireAdmin(ctx);

    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      throw new ConvexError("Sequence value must be a non-negative finite number.");
    }

    const counter = await ctx.db
      .query("counters")
      .withIndex("by_name", (q) => q.eq("name", name))
      .first();
    if (counter) {
      await ctx.db.patch(counter._id, { value });
    } else {
      await ctx.db.insert("counters", { name, value });
    }
  },
});

/**
 * Wipe every business record (admin "erase everything" tool).
 *
 * Security: Administrator ONLY.
 * Safety: Requires a typed confirmation string to prevent accidental wipes.
 * Audit: Writes an audit entry before and after the wipe.
 */
export const clearAll = mutation({
  args: {
    /** Must be exactly "ERASE ALL DATA" to proceed. */
    confirm: v.string(),
  },
  handler: async (ctx, { confirm }) => {
    if (confirm !== "ERASE ALL DATA") {
      throw new ConvexError(
        'Type "ERASE ALL DATA" exactly to confirm this irreversible action.',
      );
    }

    const authz = await requireAdmin(ctx);

    // Count records before wiping so the audit entry is informative.
    let totalDeleted = 0;
    for (const collection of DATA_COLLECTIONS) {
      const rows = await ctx.db
        .query("records")
        .withIndex("by_collection", (q) => q.eq("collection", collection))
        .collect();
      totalDeleted += rows.length;
    }

    // Audit-log the wipe BEFORE deleting so the trail is always present.
    await ctx.db.insert("records", {
      collection: "audit",
      id: `audit-clear-${Date.now()}`,
      value: {
        id: `audit-clear-${Date.now()}`,
        action: "ALL DATA ERASED",
        module: "settings",
        actorName: actorDisplayName(authz),
        actorEmail: authz.email,
        memberId: null,
        recordId: null,
        timestamp: Date.now(),
        previous: null,
        next: null,
        reason: `Admin wiped ${totalDeleted} records across ${DATA_COLLECTIONS.length} collections.`,
      },
    });

    // Now delete all business data — audit collection is excluded so the
    // trail above (and all prior audit entries) survive the wipe.
    for (const collection of DATA_COLLECTIONS) {
      const rows = await ctx.db
        .query("records")
        .withIndex("by_collection", (q) => q.eq("collection", collection))
        .collect();
      // Attachments live in file storage, not in the row — remove them too.
      if (collection === "transactions") {
        await eraseTransactionAttachments(ctx, rows);
      }
      for (const row of rows) {
        await ctx.db.delete(row._id);
      }
    }
  },
});

/**
 * Wipe only the record types an Administrator picks ("clear selected").
 *
 * Security: Administrator ONLY, and only the business collections the wipe
 * tool exposes — the audit trail and settings are never selectable here.
 * Safety: Requires a typed confirmation string to prevent accidental wipes.
 * Audit: One entry is written before the wipe, naming what was cleared.
 */
export const clearCollections = mutation({
  args: {
    /** Collections to erase, e.g. ["dues", "receipts"]. */
    collections: v.array(v.string()),
    /** Must be exactly "CLEAR SELECTED DATA" to proceed. */
    confirm: v.string(),
  },
  handler: async (ctx, { collections, confirm }) => {
    if (confirm !== "CLEAR SELECTED DATA") {
      throw new ConvexError(
        'Type "CLEAR SELECTED DATA" exactly to confirm this irreversible action.',
      );
    }

    const authz = await requireAdmin(ctx);

    const requested: string[] = [...new Set<string>(collections)];
    if (requested.length === 0) {
      throw new ConvexError("Choose at least one kind of data to clear.");
    }
    const invalid = requested.filter(
      (collection) =>
        !(CLEARABLE_COLLECTIONS as readonly string[]).includes(collection),
    );
    if (invalid.length > 0) {
      throw new ConvexError(
        `These record types cannot be cleared: ${invalid.join(", ")}.`,
      );
    }

    // Read every clearable collection, not just the ticked ones: the plan has
    // to see which surviving records point at the rows that are about to go.
    const rows: ClearRow[] = [];
    const storedById = new Map<
      string,
      { collection: string; value: Record<string, unknown> }
    >();
    for (const collection of CLEARABLE_COLLECTIONS) {
      const stored = await ctx.db
        .query("records")
        .withIndex("by_collection", (q) => q.eq("collection", collection))
        .collect();
      for (const row of stored) {
        const value = (row.value ?? {}) as Record<string, unknown>;
        rows.push({ collection, id: row.id, value });
        storedById.set(`${collection}\u0000${row.id}`, { collection, value });
      }
    }

    // The same pure planner the confirmation dialog uses, so what the
    // Administrator was warned about is exactly what happens here.
    const plan = planClear(requested, rows);

    const summary = requested
      .map((collection) => `${collection} (${(plan.remove[collection] ?? []).length})`)
      .join(", ");
    const linkedSummary = plan.linked
      .map((entry) => `${entry.collection} (${entry.count})`)
      .join(", ");
    const auditId = `audit-clear-${Date.now()}`;

    // Audit-log the wipe BEFORE deleting so the trail is always present.
    await ctx.db.insert("records", {
      collection: "audit",
      id: auditId,
      value: {
        id: auditId,
        action: "SELECTED DATA ERASED",
        module: "settings",
        actorName: actorDisplayName(authz),
        actorEmail: authz.email,
        memberId: null,
        recordId: null,
        timestamp: Date.now(),
        previous: null,
        next: null,
        reason: `Admin wiped ${plan.deleted} records from: ${summary}.${
          linkedSummary
            ? ` Linked records erased with them: ${linkedSummary}.`
            : ""
        }${plan.unlink.length > 0 ? ` ${plan.unlink.length} record${plan.unlink.length === 1 ? "" : "s"} kept with links cleared.` : ""}`,
      },
    });

    // Files attached to an erased transaction go with it.
    for (const id of plan.remove.transactions ?? []) {
      const stored = storedById.get(`transactions\u0000${id}`);
      if (stored) await eraseTransactionAttachments(ctx, [stored]);
    }

    for (const [collection, ids] of Object.entries(plan.remove)) {
      for (const id of ids) {
        const row = await ctx.db
          .query("records")
          .withIndex("by_collection_id", (q) =>
            q.eq("collection", collection).eq("id", id),
          )
          .first();
        if (row) await ctx.db.delete(row._id);
      }
    }

    // Surviving records that named an erased row lose the reference instead
    // of keeping a link to nothing.
    for (const link of plan.unlink) {
      const row = await ctx.db
        .query("records")
        .withIndex("by_collection_id", (q) =>
          q.eq("collection", link.collection).eq("id", link.id),
        )
        .first();
      if (!row) continue;
      const value = row.value as Record<string, unknown>;
      await ctx.db.patch(row._id, { value: { ...value, [link.field]: null } });
    }

    const counts: Record<string, number> = {};
    for (const collection of requested) {
      counts[collection] = (plan.remove[collection] ?? []).length;
    }

    return {
      deleted: plan.deleted,
      counts,
      linked: plan.linked,
      unlinked: plan.unlink.length,
      /** Collections that lost at least one row (for the client's caches). */
      touched: Object.keys(plan.remove),
    };
  },
});

/**
 * Standard Convex file-upload URL for receipt attachments.
 *
 * Security: requires a signed-in user whose role may record transactions or
 * receipts — an anonymous caller must not be able to mint upload URLs.
 */
export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    const authz = await getUserAuthz(ctx);
    const allowed = EDIT_MODULES[authz.role] ?? [];
    if (!allowed.includes("treasury") && !allowed.includes("receipts")) {
      throw new ConvexError(
        "Your role does not have permission to attach receipt files.",
      );
    }
    return await ctx.storage.generateUploadUrl();
  },
});
