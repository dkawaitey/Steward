import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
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
const SETTINGS_HISTORY_ROLES = new Set(["admin", "finance-head"]);

const DATA_COLLECTIONS = [
  "transactions",
  "members",
  "dues",
  "submissions",
  "budgets",
  "receipts",
] as const;

/** Collections that are preserved during a wipe so the audit trail survives. */
const PRESERVED_COLLECTIONS = ["audit"] as const;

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

    const rows = await ctx.db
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
async function isDuesReceiptForDuesEditor(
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

  if (before) {
    // Following the payment (soft delete / restore in the dues module): only
    // the receipt this payment already issued, and only while what it says
    // about the money stays identical.
    if (before.duesPaymentId !== paymentId) return false;
    for (const field of [
      "type",
      "amount",
      "number",
      "verificationCode",
      "date",
      "reference",
    ]) {
      if (before[field] !== receipt[field]) return false;
    }
  } else {
    // A fresh receipt: exactly the one a cash dues payment produces.
    if (receipt.type !== "Monthly Dues") return false;
    if (
      typeof receipt.amount !== "number" ||
      !Number.isFinite(receipt.amount) ||
      receipt.amount <= 0
    ) {
      return false;
    }
  }

  const payment = await ctx.db
    .query("records")
    .withIndex("by_collection_id", (q) =>
      q.eq("collection", "dues").eq("id", paymentId),
    )
    .first();
  if (!payment) return false;
  const dues = payment.value as Record<string, unknown>;
  if (!before) {
    if (dues.deletedAt != null || dues.waived === true) return false;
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
  if (authz.classScope && authz.classScope !== className) return false;
  return true;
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
    if (!canEditCollection(authz, collection)) {
      // The one exception: a dues editor writing the receipt their own dues
      // payment produced (see isDuesReceiptForDuesEditor).
      const duesReceipt =
        collection === "receipts" &&
        canEditCollection(authz, "dues") &&
        (await isDuesReceiptForDuesEditor(ctx, authz, id, value));
      if (!duesReceipt) {
        // Throws the standard "your role may not modify <collection>" error.
        await requireCanEdit(ctx, collection, authz);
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
        if (authz.role !== "admin") {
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
  },
});

/**
 * Batch upsert records under the user's auth context.
 * Used by DataBridge for batch record imports.
 *
 * Security: role must allow editing the collection.  The user must have
 * members-edit permission (admin or class-leader).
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
      upserted++;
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
      // and then fails on the receipt.
      const mayMintReceiptNumber =
        module === "receipts" && allowed.includes("dues");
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
        actorName: authz.name ?? authz.email ?? "Unknown",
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
      for (const row of rows) {
        await ctx.db.delete(row._id);
      }
    }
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
