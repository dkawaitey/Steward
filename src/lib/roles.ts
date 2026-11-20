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
  "finance-head": ["dues", "submissions", "dues-settings", "treasury", "budget", "receipts"],
  treasurer: ["dues", "submissions", "treasury", "receipts"],
  "class-leader": ["dues", "submissions"],
  auditor: [],
  ordinary: [],
  none: [],
};

const DELETE: Record<SystemRole, Module[]> = {
  admin: ["members", "dues", "submissions", "treasury", "budget", "receipts"],
  "finance-head": ["dues", "submissions", "treasury", "budget", "receipts"],
  treasurer: ["dues", "submissions", "treasury", "receipts"],
  "class-leader": ["dues"],
  auditor: [],
  ordinary: [],
  none: [],
};

const APPROVE: Record<SystemRole, Module[]> = {
  admin: ["submissions", "budget", "dues-settings"],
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
  /** Auditor or unlinked — cannot modify financial records. */
  readOnly: boolean;
  /** Administrator, Finance Head and Treasurer may also hold Class Leader duties. */
  isAdmin: boolean;
  /** True when the user acts as a Class Leader — either a dedicated Class Leader
   *  or an org-level role (Admin/Finance Head/Treasurer) with alsoClassLeader. */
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

/** Positions that may also hold Class Leader duties for their own class. */
export const CLASS_LEADER_ELIGIBLE_ROLES: SystemRole[] = [
  "admin",
  "finance-head",
  "treasurer",
];

function isEligibleDualRole(role: SystemRole): boolean {
  return CLASS_LEADER_ELIGIBLE_ROLES.includes(role);
}

export function buildPermissions(
  position?: string | null,
  className?: string | null,
  alsoClassLeader = false,
): Permissions {
  const role = roleForPosition(position);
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
    effectiveIsClassLeader,
    canView: (m) => has(VIEW, role, m),
    canEdit: (m) => has(EDIT, role, m),
    canDelete: (m) => has(DELETE, role, m),
    canApprove: (m) => has(APPROVE, role, m),
    // Administrator only — matches EDIT_MODULES.members on the server.
    canAddMembers: () => role === "admin",
    inScope: (c) => {
      // Admin / Finance Head / Treasurer / Auditor always see all classes
      // (org-wide access for user management, reporting, etc.).
      // The class filter on individual pages defaults to their class when
      // effectiveIsClassLeader is true.
      if (role === "admin" || role === "finance-head" || role === "treasurer" || role === "auditor") {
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
  if (role === "class-leader" || role === "ordinary") {
    return className || "No class assigned";
  }
  // Admin / Finance Head / Treasurer always have org-wide access
  return "All classes";
}
