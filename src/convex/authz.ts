/**
 * Server-side authorization module for Steward.
 *
 * Every mutation that writes or deletes financial/member data MUST call
 * the appropriate helper from this module BEFORE performing the operation.
 * The frontend permission model in src/lib/roles.ts is the reference —
 * this module mirrors its logic on the server so a direct Convex API call
 * cannot bypass role checks.
 */

import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError } from "convex/values";
import type { GenericQueryCtx } from "convex/server";
import type { DataModel } from "./_generated/dataModel";

/**
 * The slice of Convex context this module needs.
 *
 * Typed from the QUERY context so it accepts both query and mutation callers
 * (a writer's `db` is assignable to a reader's, never the other way round) —
 * reads and writes are authorized by the same helpers.
 */
export type Ctx = Pick<GenericQueryCtx<DataModel>, "db" | "auth">;

/* ------------------------------------------------------------------ */
/* Role & scope types (mirrors src/lib/roles.ts)                       */
/* ------------------------------------------------------------------ */

export type SystemRole =
  | "admin"
  | "youth-president"
  | "finance-head"
  | "treasurer"
  | "class-leader"
  | "auditor"
  | "ordinary"
  | "none";

export interface UserAuthz {
  /** Convex user _id. */
  userId: string;
  /** Derived system role. */
  role: SystemRole;
  /** Assigned class — only meaningful for Class Leaders / Members. */
  classScope: string | null;
  /** Whether this is the very first account (initial Administrator). */
  isFirstAdmin: boolean;
  /** The user's display email (for audit logging). */
  email: string | null;
  /** The user's display name (for audit logging). */
  name: string | null;
  /** The name on the member record this account is linked to, if any. */
  memberName?: string | null;
}

/**
 * The first name Steward shows for a person.
 *
 * Mirrors src/lib/names.ts: the dashboard greets a linked member by the first
 * word of their profile name, and every notice, delivery log and audit entry
 * names people the same way — so a recorded payment reads "recorded by Kofi",
 * never "recorded by kofi@example.com".
 */
export function firstName(name?: string | null): string | null {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  return first || null;
}

/**
 * The name to show for whoever performed an action: the first name on their
 * linked member profile first, then the first name on their account, and only
 * as a last resort their email.
 */
export function actorDisplayName(
  authz: Pick<UserAuthz, "memberName" | "name" | "email">,
  fallback = "Unknown",
): string {
  return (
    firstName(authz.memberName) ??
    firstName(authz.name) ??
    authz.email ??
    fallback
  );
}

/* ------------------------------------------------------------------ */
/* Permission matrices (mirrors src/lib/roles.ts EDIT / DELETE)         */
/* ------------------------------------------------------------------ */

/** Modules each role may create or modify records in. */
export const EDIT_MODULES: Record<SystemRole, string[]> = {
  admin: [
    "members",
    "dues",
    "submissions",
    "dues-settings",
    "treasury",
    "budget",
    "receipts",
    "settings",
    "audit-log",
  ],
  // Same reach as the Administrator; the account controls (user management,
  // data wipes, delivery status, Google Drive) stay behind requireAdmin.
  "youth-president": [
    "members",
    "dues",
    "submissions",
    "dues-settings",
    "treasury",
    "budget",
    "receipts",
    "settings",
    "audit-log",
  ],
  "finance-head": [
    "dues",
    "submissions",
    "dues-settings",
    "settings",
    "treasury",
    "budget",
    "receipts",
  ],
  treasurer: ["dues", "submissions", "treasury", "receipts"],
  "class-leader": ["dues", "submissions"],
  auditor: [],
  ordinary: [],
  none: [],
};

/** Modules each role may permanently delete records from. */
const DELETE_MODULES: Record<SystemRole, string[]> = {
  admin: ["members", "dues", "submissions", "treasury", "budget", "receipts"],
  "youth-president": [
    "members",
    "dues",
    "submissions",
    "treasury",
    "budget",
    "receipts",
  ],
  "finance-head": ["dues", "submissions", "treasury", "budget", "receipts"],
  treasurer: ["dues", "submissions", "treasury", "receipts"],
  "class-leader": ["dues"],
  auditor: [],
  ordinary: [],
  none: [],
};

/** Modules each role may approve records in (accept/reject submissions, etc.). */
const APPROVE_MODULES: Record<SystemRole, string[]> = {
  admin: ["submissions", "budget", "dues-settings"],
  "youth-president": ["submissions", "budget", "dues-settings"],
  "finance-head": ["submissions", "budget", "dues-settings"],
  treasurer: ["submissions"],
  "class-leader": [],
  auditor: [],
  ordinary: [],
  none: [],
};

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/**
 * Modules each role may READ (mirrors VIEW in src/lib/roles.ts).
 *
 * Reads are enforced server-side for exactly the same reason writes are: a
 * client can call `api.data.list` directly with any collection name, so the
 * frontend gate alone would expose the whole ledger.
 *
 * `ordinary` (a plain Member) is allowed the member directory — the dues page
 * needs class-mates' names — but receives a redacted projection (see
 * redactMemberForClassMember); everything else is refused.
 */
export const READ_MODULES: Record<SystemRole, string[]> = {
  admin: [
    "members",
    "dues",
    "submissions",
    "dues-settings",
    "treasury",
    "budget",
    "receipts",
    "reports",
    "recycle-bin",
    "audit-log",
    "settings",
  ],
  "youth-president": [
    "members",
    "dues",
    "submissions",
    "dues-settings",
    "treasury",
    "budget",
    "receipts",
    "reports",
    "recycle-bin",
    "audit-log",
    "settings",
  ],
  "finance-head": [
    "members",
    "dues",
    "submissions",
    "dues-settings",
    "settings",
    "treasury",
    "budget",
    "receipts",
    "reports",
  ],
  treasurer: ["members", "dues", "submissions", "treasury", "receipts", "reports"],
  "class-leader": ["members", "dues", "submissions", "reports"],
  auditor: [
    "members",
    "dues",
    "submissions",
    "treasury",
    "budget",
    "receipts",
    "reports",
    "recycle-bin",
    "audit-log",
  ],
  // Members see their own class's dues + the names attached to them.
  ordinary: ["dues", "members"],
  none: [],
};

/** Roles with organisation-wide reach (every class, no redaction). */
const ORG_ROLES: SystemRole[] = [
  "admin",
  "youth-president",
  "finance-head",
  "treasurer",
  "auditor",
];

export function isOrgRole(role: SystemRole): boolean {
  return ORG_ROLES.includes(role);
}

/** How much of a collection a caller may read. */
export type ReadScope =
  | { kind: "all" }
  | { kind: "class"; className: string }
  | { kind: "none" };

/** Resolve the read scope for an authorization context. */
export function readScopeFor(authz: UserAuthz): ReadScope {
  if (isOrgRole(authz.role)) return { kind: "all" };
  if (
    (authz.role === "class-leader" || authz.role === "ordinary") &&
    authz.classScope
  ) {
    return { kind: "class", className: authz.classScope };
  }
  return { kind: "none" };
}

/** Whether a role may read the given collection at all. */
export function canReadCollection(role: SystemRole, collection: string): boolean {
  const module = collectionToModule(collection);
  if (!module) return false;
  return (READ_MODULES[role] ?? []).includes(module);
}

/** Active = not soft-deleted. */
function isActive(value: Record<string, unknown>): boolean {
  return value.deletedAt === null || value.deletedAt === undefined;
}

/**
 * Member fields a plain Member may see about their class-mates. Everything else
 * (phone, email, area, notes, linkage to other accounts) stays server-side.
 */
const MEMBER_FIELDS_FOR_CLASS_MEMBER = [
  "id",
  "memberId",
  "name",
  "className",
  "leadershipPosition",
  "alsoClassLeader",
  "membershipStatus",
  // Needed client-side to show a late joiner's earlier months as not billed.
  "duesStartPeriod",
  "deletedAt",
] as const;

/**
 * Redact a member record for a plain Member's view.
 *
 * `callerEmail` is the reader's own identity: their own link is returned (the
 * client resolves which member record *they* are by matching it — without it a
 * Member could not determine their own role and would be locked out), while a
 * class-mate's link to some other account is withheld.
 */
export function redactMemberForClassMember(
  value: Record<string, unknown>,
  callerEmail?: string | null,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of MEMBER_FIELDS_FOR_CLASS_MEMBER) {
    if (field in value) out[field] = value[field];
  }
  const linked = value.accountLinkedEmail;
  const own = callerEmail?.trim().toLowerCase();
  if (
    typeof linked === "string" &&
    own &&
    linked.trim().toLowerCase() === own
  ) {
    out.accountLinkedEmail = linked;
  }
  return out;
}

/**
 * Apply a read scope to rows fetched from the `records` table.
 *
 * Pure so the filtering rules are unit-tested: soft-deleted rows are dropped
 * for class-scoped callers (the recycle bin is an admin/auditor view), and dues
 * are matched through the member they belong to, because a dues record has no
 * class of its own.
 */
export function filterReadableRows(
  collection: string,
  rows: readonly { value: unknown }[],
  scope: ReadScope,
  memberClassById: ReadonlyMap<string, string> = new Map(),
): Record<string, unknown>[] {
  if (scope.kind === "none") return [];

  // Org-level roles see everything, including soft-deleted records for the
  // recycle bin.
  if (scope.kind === "all") {
    return rows.map((row) => row.value as Record<string, unknown>);
  }

  const wanted = scope.className;
  switch (collection) {
    case "members":
    case "submissions":
      return rows
        .map((row) => row.value as Record<string, unknown>)
        .filter((v) => v.className === wanted && isActive(v));
    case "dues":
      return rows
        .map((row) => row.value as Record<string, unknown>)
        .filter(
          (v) =>
            typeof v.memberId === "string" &&
            memberClassById.get(v.memberId) === wanted &&
            isActive(v),
        );
    default:
      // Anything else is not class-scoped — the module gate already refused.
      return [];
  }
}

/** Map a record collection name to the permission module it belongs to. */
function collectionToModule(collection: string): string {
  switch (collection) {
    case "members":
      return "members";
    case "dues":
      return "dues";
    case "submissions":
      return "submissions";
    case "transactions":
      return "treasury";
    case "budgets":
      return "budget";
    case "receipts":
      return "receipts";
    case "audit":
      return "audit-log";
    case "settings":
      return "settings";
    default:
      return "";
  }
}

/**
 * The ministry positions Steward understands, in their display spelling.
 * Stored records may carry older/imported spellings ("admin", "classLeader",
 * "finance head", …), so every comparison goes through `normalizePosition`
 * instead of matching the raw string. An unrecognised position ("coordinator",
 * "worker") stays unmapped rather than being guessed at. */
export type MinistryPosition =
  | "Administrator"
  | "Finance Head"
  | "Treasurer"
  | "Class Leader"
  | "Auditor"
  | "Youth President"
  | "Organizer"
  | "Evangelism Coordinator"
  | "Secretary"
  | "Member";

/** Canonical spelling for a stored position, or null if it is not a role we know. */
export function normalizePosition(raw?: string | null): MinistryPosition | null {
  const key = (raw ?? "").trim().toLowerCase().replace(/[^a-z]/g, "");
  switch (key) {
    case "administrator":
    case "admin":
      return "Administrator";
    case "financehead":
    case "finance":
      return "Finance Head";
    case "treasurer":
      return "Treasurer";
    case "classleader":
      return "Class Leader";
    case "auditor":
      return "Auditor";
    case "youthpresident":
      return "Youth President";
    case "organizer":
      return "Organizer";
    case "evangelismcoordinator":
      return "Evangelism Coordinator";
    case "secretary":
      return "Secretary";
    case "member":
    case "ordinarymember":
      return "Member";
    default:
      return null;
  }
}

/** Resolve the ministry position string to a SystemRole. */
function positionToRole(position?: string | null): SystemRole {
  switch (normalizePosition(position)) {
    case "Administrator":
      return "admin";
    case "Finance Head":
      return "finance-head";
    case "Treasurer":
      return "treasurer";
    case "Class Leader":
      return "class-leader";
    case "Auditor":
      return "auditor";
    // The Youth President holds the Administrator's reach (see EDIT_MODULES).
    case "Youth President":
      return "youth-president";
    // Member-level positions; a Class Leader duty is applied in getUserAuthz.
    case "Organizer":
    case "Evangelism Coordinator":
    case "Secretary":
    case "Member":
      return "ordinary";
    default:
      return "none";
  }
}

/** Org-level positions — the people a submission is reviewed by. */
export const REVIEWER_POSITIONS: ReadonlySet<MinistryPosition> = new Set([
  "Administrator",
  "Youth President",
  "Finance Head",
  "Treasurer",
]);

/**
 * Positions that may also serve as Class Leader of their own class.
 *
 * Mirrors DUAL_ROLE_POSITIONS in src/lib/roles.ts: the finance offices keep
 * their own role and gain the class scope, while a Secretary / Organizer /
 * Evangelism Coordinator takes on the Class Leader's access outright.
 */
export const DUAL_ROLE_POSITIONS: ReadonlySet<MinistryPosition> = new Set([
  "Administrator",
  "Finance Head",
  "Treasurer",
  "Secretary",
  "Organizer",
  "Evangelism Coordinator",
]);

/** Whether a stored position may carry Class Leader duties alongside its own. */
export function canHoldClassLeaderDuties(position?: string | null): boolean {
  const normalized = normalizePosition(position);
  return normalized !== null && DUAL_ROLE_POSITIONS.has(normalized);
}

/** Whether a position reviews class submissions (Administrator / Finance Head / Treasurer). */
export function isReviewerPosition(position?: string | null): boolean {
  const normalized = normalizePosition(position);
  return normalized !== null && REVIEWER_POSITIONS.has(normalized);
}

/** Whether a position is a Class Leader, whatever spelling the record uses. */
export function isClassLeaderPosition(position?: string | null): boolean {
  return normalizePosition(position) === "Class Leader";
}

/* ------------------------------------------------------------------ */
/* Core: resolve the calling user's authorization context               */
/* ------------------------------------------------------------------ */

export async function getUserAuthz(ctx: Ctx): Promise<UserAuthz> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) {
    throw new ConvexError("Not authenticated.");
  }

  const user = await ctx.db.get(userId);
  if (!user) {
    throw new ConvexError("User account not found.");
  }

  const email = user.email?.trim().toLowerCase() ?? null;
  const name = user.name ?? null;

  // ── First-admin fast path ──
  const firstAdmin = await ctx.db.query("firstAdmin").first();
  if (firstAdmin && email && firstAdmin.email.toLowerCase() === email) {
    // First admin is always Administrator with full scope — even before
    // they link a member record.
    return {
      userId: userId as unknown as string,
      role: "admin",
      classScope: null,
      isFirstAdmin: true,
      email,
      name,
    };
  }

  // ── Look up linked member record ──
  if (!email) {
    return {
      userId: userId as unknown as string,
      role: "none",
      classScope: null,
      isFirstAdmin: false,
      email: null,
      name,
    };
  }

  const members = await ctx.db
    .query("records")
    .withIndex("by_collection", (q) => q.eq("collection", "members"))
    .collect();

  const linked = members.find((m) => {
    const v = m.value as Record<string, unknown>;
    const linkedEmail = v.accountLinkedEmail;
    return (
      typeof linkedEmail === "string" &&
      linkedEmail.trim().toLowerCase() === email
    );
  });

  if (!linked) {
    return {
      userId: userId as unknown as string,
      role: "none",
      classScope: null,
      isFirstAdmin: false,
      email,
      name,
    };
  }

  const v = linked.value as Record<string, unknown>;
  const position = v.leadershipPosition as string | undefined;
  const className = v.className as string | undefined;
  const alsoClassLeader = v.alsoClassLeader === true;

  let role = positionToRole(position);
  // A member-level position (Secretary, Organizer, Evangelism Coordinator) that
  // also serves as Class Leader acts as a Class Leader of their own class.
  const memberDualRole =
    role === "ordinary" &&
    alsoClassLeader &&
    canHoldClassLeaderDuties(position);
  if (memberDualRole) role = "class-leader";

  // Determine class scope.
  // - Dedicated Class Leaders are scoped to their class.
  // - Members are scoped to their class (read-only).
  // - Org-level roles (Admin, Finance Head, Treasurer) have org-wide scope,
  //   but if alsoClassLeader is true, they additionally get class scope.
  let classScope: string | null = null;
  if (role === "class-leader" || role === "ordinary") {
    classScope = className ?? null;
  } else if (
    ["admin", "finance-head", "treasurer"].includes(role) &&
    alsoClassLeader
  ) {
    classScope = className ?? null;
  }

  return {
    userId: userId as unknown as string,
    role,
    classScope,
    isFirstAdmin: false,
    email,
    name,
    memberName: typeof v.name === "string" ? v.name : null,
  };
}

/* ------------------------------------------------------------------ */
/* Authorization checks                                                */
/* ------------------------------------------------------------------ */

/**
 * Whether a role may append an audit entry.
 *
 * The audit trail is written by the CLIENT right after every business change
 * (see writeAudit in src/lib/db.ts), so "holds the audit-log module" is the
 * wrong question — that module is Administrator-only, which made every
 * Treasurer / Finance Head / Class Leader write fail. Where the audit entry is
 * written before the ledger row (accepting a class submission), the whole
 * change was lost with it. Any role that may edit at least one module may log
 * its own work; read-only roles (Auditor, a plain Member, an unlinked account)
 * may not.
 */
export function canAppendAudit(role: SystemRole): boolean {
  return (EDIT_MODULES[role] ?? []).length > 0;
}

/**
 * Whether a resolved caller may create / modify records in a collection.
 *
 * The audit collection is the one exception: it is appended to by everyone who
 * can change something, not only by the roles that hold the audit-log module.
 */
export function canEditCollection(
  authz: UserAuthz,
  collection: string,
): boolean {
  const module = collectionToModule(collection);
  if (!module) return false;
  if ((EDIT_MODULES[authz.role] ?? []).includes(module)) return true;
  return module === "audit-log" && canAppendAudit(authz.role);
}

/**
 * Throw if the user cannot EDIT (create / modify) records in the given
 * collection.  Returns the resolved authz for downstream use.
 *
 * `resolved` lets a caller that already looked the role up (and may be
 * considering an exception to the rule) reuse that lookup instead of paying
 * for it twice.
 */
export async function requireCanEdit(
  ctx: Ctx,
  collection: string,
  resolved?: UserAuthz,
): Promise<UserAuthz> {
  const authz = resolved ?? (await getUserAuthz(ctx));
  if (canEditCollection(authz, collection)) return authz;
  throw new ConvexError(
    `Your role (${authz.role}) does not have permission to modify ${collection} records.`,
  );
}

/**
 * Throw if the user cannot PERMANENTLY DELETE records from the given
 * collection.
 */
export async function requireCanDelete(
  ctx: Ctx,
  collection: string,
): Promise<UserAuthz> {
  const authz = await getUserAuthz(ctx);
  const module = collectionToModule(collection);
  const allowed = DELETE_MODULES[authz.role] ?? [];
  if (!module || !allowed.includes(module)) {
    throw new ConvexError(
      `Your role (${authz.role}) does not have permission to delete ${collection} records.`,
    );
  }
  return authz;
}

/**
 * Throw if the user is not an Administrator.
 */
export async function requireAdmin(ctx: Ctx): Promise<UserAuthz> {
  const authz = await getUserAuthz(ctx);
  if (authz.role !== "admin") {
    throw new ConvexError("Administrator access required.");
  }
  return authz;
}

/**
 * Throw if the user cannot approve (accept / reject) records in the
 * given module.
 */
export async function requireCanApprove(
  ctx: Ctx,
  module: string,
): Promise<UserAuthz> {
  const authz = await getUserAuthz(ctx);
  const allowed = APPROVE_MODULES[authz.role] ?? [];
  if (!allowed.includes(module)) {
    throw new ConvexError(
      `Your role (${authz.role}) does not have permission to approve ${module} records.`,
    );
  }
  return authz;
}

/* ------------------------------------------------------------------ */
/* Class-scope enforcement                                             */
/* ------------------------------------------------------------------ */

/**
 * Ensure the user has access to the given class.
 *
 * - Admin, Finance Head, Treasurer, Auditor → always in scope.
 * - Class Leader → only their assigned class.
 * - Member → only their assigned class.
 * - None → never in scope.
 *
 * Throws if the user is not authorized for the class.
 */export function requireClassScope(
  authz: UserAuthz,
  className: string,
): void {
  // Org-level roles (admin, finance-head, treasurer, auditor) always
  // have org-wide access, even when they also serve as a Class Leader.
  if (isOrgRole(authz.role)) {
    return; // org-wide access
  }
  if (
    (authz.role === "class-leader" || authz.role === "ordinary") &&
    authz.classScope === className
  ) {
    return; // scoped access matches
  }
  throw new ConvexError(
    `You do not have access to ${className} Class.`,
  );
}

/** Collections whose records are owned by a single class. */
const CLASS_SCOPED_COLLECTIONS = new Set(["members", "submissions", "dues"]);

/**
 * Resolve the class a record belongs to, server-side only.
 *
 * `members` and `submissions` carry `className`, but a dues payment carries
 * only `memberId` — so its class must be read from the member record. The
 * client cannot influence this, which is what closes the hole where a Class
 * Leader could omit `className` and write dues for another class.
 */
async function resolveRecordClass(
  ctx: Ctx,
  collection: string,
  value: Record<string, unknown>,
): Promise<string | null> {
  if (collection === "dues") {
    const memberId = value.memberId;
    if (typeof memberId !== "string" || !memberId) return null;
    const member = await ctx.db
      .query("records")
      .withIndex("by_collection_id", (q) =>
        q.eq("collection", "members").eq("id", memberId),
      )
      .first();
    if (!member) return null;
    const v = member.value as Record<string, unknown>;
    return typeof v.className === "string" ? v.className : null;
  }
  return typeof value.className === "string" ? value.className : null;
}

/**
 * Enforce class scope for a record being written or deleted.
 *
 * Org-level roles pass through. For everyone else the class is resolved from
 * trusted server state, and an unresolvable class is REFUSED rather than
 * skipped — fail closed, never "no className means no check".
 */
export async function enforceRecordClassScope(
  ctx: Ctx,
  authz: UserAuthz,
  collection: string,
  value: Record<string, unknown>,
): Promise<void> {
  if (!CLASS_SCOPED_COLLECTIONS.has(collection)) return;
  if (authz.role === "admin" || authz.role === "finance-head") return;
  // Treasurer and Auditor have org-wide reach too, but a dual-role Treasurer
  // who also leads a class keeps full finance permissions (see requireClassScope).
  if (isOrgRole(authz.role)) return;
  if (!authz.classScope) {
    throw new ConvexError(
      `You do not have a class assigned, so you cannot modify ${collection} records.`,
    );
  }
  const className = await resolveRecordClass(ctx, collection, value);
  if (!className) {
    throw new ConvexError(
      `Could not verify which class this ${collection} record belongs to, so the change was refused.`,
    );
  }
  requireClassScope(authz, className);
}

/**
 * Validate that a financial amount is reasonable.
 * Amounts are in pesewas (minor currency units).
 */
export function validateAmount(
  amount: number,
  fieldName: string,
): void {
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    throw new ConvexError(`${fieldName} must be a valid number.`);
  }
  if (amount < 0) {
    throw new ConvexError(`${fieldName} cannot be negative.`);
  }
  if (amount > 100_000_000_00) {
    // 100,000,000.00 GHS — absurd upper bound
    throw new ConvexError(`${fieldName} exceeds maximum allowed value.`);
  }
}

/**
 * Validate a submission status transition.
 *
 * Allowed transitions:
 *   Draft → Submitted
 *   Submitted → Accepted
 *   Submitted → Rejected
 *   Rejected → (must create new draft)
 *   Accepted → (immutable)
 */
export function validateSubmissionTransition(
  currentStatus: string,
  newStatus: string,
  authz: UserAuthz,
): void {
  if (currentStatus === newStatus) return; // no change

  if (currentStatus === "Accepted") {
    throw new ConvexError("Accepted submissions are immutable.");
  }

  if (currentStatus === "Submitted" && newStatus === "Accepted") {
    // Requires approval permission
    const allowed = APPROVE_MODULES[authz.role] ?? [];
    if (!allowed.includes("submissions")) {
      throw new ConvexError(
        "Only a Treasurer, Finance Head, or Administrator can accept submissions.",
      );
    }
    return;
  }

  if (currentStatus === "Submitted" && newStatus === "Rejected") {
    const allowed = APPROVE_MODULES[authz.role] ?? [];
    if (!allowed.includes("submissions")) {
      throw new ConvexError(
        "Only a Treasurer, Finance Head, or Administrator can reject submissions.",
      );
    }
    return;
  }

  if (currentStatus === "Draft" && newStatus === "Submitted") {
    // Class Leaders can submit their own drafts
    return;
  }

  // Any other transition is not allowed
  throw new ConvexError(
    `Invalid status transition: ${currentStatus} → ${newStatus}.`,
  );
}

/**
 * Validate that a role value is legitimate.
 * Prevents mass-assignment of arbitrary roles.
 */
export function validateRole(role: string): void {
  const valid = new Set([
    "Administrator",
    "Finance Head",
    "Treasurer",
    "Class Leader",
    "Auditor",
    "Youth President",
    "Organizer",
    "Evangelism Coordinator",
    "Secretary",
    "Member",
    "Ordinary Member", // backward compat
  ]);
  if (!valid.has(role)) {
    throw new ConvexError(`Invalid ministry position: ${role}`);
  }
}

/**
 * Validate a membership status value.
 */
export function validateMembershipStatus(status: string): void {
  if (status !== "active" && status !== "inactive") {
    throw new ConvexError(`Invalid membership status: ${status}`);
  }
}

/**
 * Validate a class name.
 */
export function validateClassName(className: string): void {
  const valid = new Set(["Millison", "Reuben", "Romina", "Jacob"]);
  if (!valid.has(className)) {
    throw new ConvexError(`Invalid class name: ${className}`);
  }
}
