/**
 * Steward roles & permissions.
 *
 * The Member Directory is the source of truth for ministry positions. The
 * system role is derived from the member's ministry position — never assigned
 * separately. Permissions follow the role; Class Leaders are scoped to their
 * assigned class automatically.
 */

export type SystemRole =
  | "admin"
  | "youth-president"
  | "finance-head"
  | "treasurer"
  | "class-leader"
  | "auditor"
  | "ordinary"
  | "none";

export type Module =
  | "members"
  | "dues"
  | "submissions"
  | "dues-settings"
  | "treasury"
  | "budget"
  | "receipts"
  | "reports"
  | "recycle-bin"
  | "audit-log"
  | "user-management"
  | "settings";

export const ROLE_LABELS: Record<SystemRole, string> = {
  admin: "Administrator",
  "youth-president": "Youth President",
  "finance-head": "Finance Head",
  treasurer: "Treasurer",
  "class-leader": "Class Leader",
  auditor: "Auditor",
  // Members carry no administrative role — they only view their own class.
  ordinary: "Member",
  none: "Unlinked",
};

/**
 * Canonical spelling for a stored ministry position, or null when it is not a
 * position Steward knows.
 *
 * Records imported from Shepherd (and older records) store slugs such as
 * "admin" or "classLeader" instead of the display labels, so every position
 * comparison goes through here rather than matching the raw string. Mirrors
 * normalizePosition in convex/authz.ts.
 */
export function normalizePosition(position?: string | null): string | null {
  const key = (position ?? "").trim().toLowerCase().replace(/[^a-z]/g, "");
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

/** Derive the system role from a ministry position (never the reverse). */
export function roleForPosition(position?: string | null): SystemRole {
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
    // The Youth President carries the Administrator's reach (see VIEW below).
    case "Youth President":
      return "youth-president";
    // Ministry positions that carry no finance office: the member sees their own
    // class's dues and nothing else, exactly like an ordinary member — unless
    // they also serve as Class Leader (see DUAL_ROLE_POSITIONS).
    case "Organizer":
    case "Evangelism Coordinator":
    case "Secretary":
    case "Member":
      return "ordinary";
    default:
      return "none";
  }
}

const ALL_MODULES: Module[] = [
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
  "user-management",
  "settings",
];

const VIEW: Record<SystemRole, Module[]> = {
  admin: ALL_MODULES,
  // The Youth President runs the ministry like the Administrator, minus the
  // account controls under Admin & Settings (user management, data tools,
  // delivery status, Google Drive uploads) and without the audit/error logs.
  "youth-president": ALL_MODULES.filter(
    (m) => m !== "user-management" && m !== "audit-log",
  ),
  "finance-head": [
    "members",
    "dues",
    "submissions",
    "dues-settings",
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
  // Members have no administrative role — read-only view of their own
  // class's monthly dues only.
  ordinary: ["dues"],
  none: [],
};

const EDIT: Record<SystemRole, Module[]> = {
  admin: ALL_MODULES,
  "youth-president": [
    "members",
    "dues",
    "submissions",
    "dues-settings",
    "treasury",
    "budget",
    "receipts",
    "settings",
  ],
  "finance-head": ["dues", "submissions", "dues-settings", "treasury", "budget", "receipts"],
  treasurer: ["dues", "submissions", "treasury", "receipts"],
  "class-leader": ["dues", "submissions"],
  auditor: [],
  ordinary: [],
  none: [],
};

const DELETE: Record<SystemRole, Module[]> = {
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

const APPROVE: Record<SystemRole, Module[]> = {
  admin: ["submissions", "budget", "dues-settings"],
  // The President records and submits, but reviewing a collection stays with
  // the Administrator and the finance team.
  "youth-president": ["budget", "dues-settings"],
  "finance-head": ["submissions", "budget", "dues-settings"],
  treasurer: ["submissions"],
  "class-leader": [],
  auditor: [],
  ordinary: [],
  none: [],
};

export interface Permissions {
  /** Derived system role. */
  role: SystemRole;
  /** Ministry position (source of truth). */
  position: string;
  /** Assigned class scope — only meaningful for Class Leaders. */
  classScope: string | null;
  /** Auditor, a plain Member or an unlinked account — cannot modify records. */
  readOnly: boolean;
  /**
   * Full Administrator — the account and delivery controls under Admin &
   * Settings (user management, data tools, delivery status, Google Drive
   * uploads) are theirs alone, as is linking a login identity.
   */
  isAdmin: boolean;
  /** Administrator or Youth President — the full ledger reach, for the
   *  destructive record tools the Administrator alone configures. */
  hasAdminReach: boolean;
  /** Organisation-wide reach: every class, no redaction. */
  isOrgRole: boolean;
  /** Whether the ledger data tools (export, clear data) are offered. */
  canUseDataTools: boolean;
  /** True when the user acts as a Class Leader — either a dedicated Class Leader,
   *  an org-level role with alsoClassLeader, or a member-level position (Secretary,
   *  Organizer, Evangelism Coordinator) that also serves as Class Leader. */
  effectiveIsClassLeader: boolean;
  canView(module: Module): boolean;
  canEdit(module: Module): boolean;
  canDelete(module: Module): boolean;
  canApprove(module: Module): boolean;
  /** Whether the user may see data for the given class. */
  inScope(className: string): boolean;
  /**
   * Whether the user may add or edit member records.
   *
   * Member records are the source of truth for roles and account linking, so
   * the Administrator alone manages them — the server enforces the same rule.
   */
  canAddMembers(): boolean;
}

function has(matrix: Record<SystemRole, Module[]>, role: SystemRole, module: Module) {
  return matrix[role].includes(module);
}

/** Roles with organisation-wide reach (every class, no redaction). */
export const ORG_ROLES: SystemRole[] = [
  "admin",
  "youth-president",
  "finance-head",
  "treasurer",
  "auditor",
];

export function isOrgRole(role: SystemRole): boolean {
  return ORG_ROLES.includes(role);
}

/** Org-level roles that may also hold Class Leader duties for their own class. */
export const CLASS_LEADER_ELIGIBLE_ROLES: SystemRole[] = [
  "admin",
  "finance-head",
  "treasurer",
];

/**
 * Ministry positions that may also serve as Class Leader of their own class.
 *
 * The finance offices keep their full finance role and gain the class's scope;
 * the member-level offices (Secretary, Organizer, Evangelism Coordinator) take
 * on the Class Leader's access outright while they carry the duties.
 */
export const DUAL_ROLE_POSITIONS = new Set([
  "Administrator",
  "Finance Head",
  "Treasurer",
  "Secretary",
  "Organizer",
  "Evangelism Coordinator",
]);

/** Whether a ministry position may carry Class Leader duties alongside its own. */
export function canHoldClassLeaderDuties(position?: string | null): boolean {
  const normalized = normalizePosition(position);
  return normalized !== null && DUAL_ROLE_POSITIONS.has(normalized);
}

function isEligibleDualRole(role: SystemRole): boolean {
  return CLASS_LEADER_ELIGIBLE_ROLES.includes(role);
}

export function buildPermissions(
  position?: string | null,
  className?: string | null,
  alsoClassLeader = false,
): Permissions {
  const baseRole = roleForPosition(position);
  // A member-level position (Secretary, Organizer, Evangelism Coordinator) that
  // also serves as Class Leader acts as a Class Leader outright — the same dues,
  // submissions and reports access, scoped to their own class.
  const memberDualRole =
    baseRole === "ordinary" && alsoClassLeader && canHoldClassLeaderDuties(position);
  const role = memberDualRole ? "class-leader" : baseRole;
  const isClassLeader = role === "class-leader";
  // A finance position (Administrator, Finance Head or Treasurer) that also
  // serves as Class Leader keeps its full finance permissions and additionally
  // carries the class-leader scope for its own class.
  const hasClassScope =
    isClassLeader || role === "ordinary" || (isEligibleDualRole(role) && alsoClassLeader);
  const classScope = hasClassScope ? className || null : null;
  const readOnly = role === "auditor" || role === "ordinary" || role === "none";
  const effectiveIsClassLeader = isClassLeader || (isEligibleDualRole(role) && alsoClassLeader);
  return {
    role,
    position: position ?? "",
    classScope,
    readOnly,
    isAdmin: role === "admin",
    hasAdminReach: role === "admin" || role === "youth-president",
    isOrgRole: isOrgRole(role),
    // The ledger wipe and export are the Administrator's tools; a Finance Head
    // has always been offered the export, so it stays available to them.
    canUseDataTools: role === "admin" || role === "finance-head",
    effectiveIsClassLeader,
    canView: (m) => has(VIEW, role, m),
    canEdit: (m) => has(EDIT, role, m),
    canDelete: (m) => has(DELETE, role, m),
    canApprove: (m) => has(APPROVE, role, m),
    // Administrator and Youth President — matches EDIT_MODULES.members on the server.
    canAddMembers: () => role === "admin" || role === "youth-president",
    inScope: (c) => {
      // Org-level roles (Administrator, Youth President, Finance Head, Treasurer,
      // Auditor) always see all classes. The class filter on individual pages
      // defaults to their class when effectiveIsClassLeader is true.
      if (isOrgRole(role)) {
        return true;
      }
      if (isClassLeader || role === "ordinary") return c === className;
      return false;
    },
  };
}

/** Human description of the permission scope, e.g. "All classes" or "Millison Class". */
export function scopeLabel(
  position?: string | null,
  className?: string | null,
  alsoClassLeader = false,
): string {
  const role = roleForPosition(position);
  if (role === "none") return "No access";
  const actsAsClassLeader =
    role === "class-leader" ||
    (role === "ordinary" && alsoClassLeader && canHoldClassLeaderDuties(position));
  if (actsAsClassLeader || role === "ordinary") {
    return className || "No class assigned";
  }
  // Org-level roles (Administrator, Youth President, Finance Head, Treasurer,
  // Auditor) always have org-wide access.
  return "All classes";
}
