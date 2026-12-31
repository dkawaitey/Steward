import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { Infer, v } from "convex/values";

// default user roles. can add / remove based on the project as needed
export const ROLES = {
  ADMIN: "admin",
  USER: "user",
  MEMBER: "member",
} as const;

export const roleValidator = v.union(
  v.literal(ROLES.ADMIN),
  v.literal(ROLES.USER),
  v.literal(ROLES.MEMBER),
);
export type Role = Infer<typeof roleValidator>;

const schema = defineSchema(
  {
    // default auth tables using convex auth.
    ...authTables, // do not remove or modify

    // the users table is the default users table that is brought in by the authTables
    users: defineTable({
      name: v.optional(v.string()), // name of the user. do not remove
      image: v.optional(v.string()), // image of the user. do not remove
      email: v.optional(v.string()), // email of the user. do not remove
      emailVerificationTime: v.optional(v.number()), // email verification time. do not remove
      isAnonymous: v.optional(v.boolean()), // is the user anonymous. do not remove

      role: v.optional(roleValidator), // role of the user. do not remove
    }).index("email", ["email"]), // index for the email. do not remove or modify

    // Singleton record naming the very first account that logged in. That
    // account is the initial Administrator until the Admin links member
    // records. Kept in Convex so "first account" is global across devices;
    // the client caches the result locally for offline use.
    firstAdmin: defineTable({
      email: v.string(),
      name: v.optional(v.string()),
      claimedAt: v.number(),
    }),

    // Synced data store. Every business record (transactions, members, dues,
    // submissions, budgets, receipts, audit log) lives as one row here under
    // its collection name; the app's own `id` field is preserved inside the
    // row so nothing else in the app has to change. schemaValidation is off,
    // so `value` is free-form JSON.
    records: defineTable({
      collection: v.string(),
      id: v.string(),
      value: v.any(),
    })
      .index("by_collection", ["collection"])
      .index("by_collection_id", ["collection", "id"]),

    // Client failure reports, one row per accepted report. Used only to
    // throttle the Error Log: a broken device retrying in a loop must not be
    // able to fill the audit trail. Rows older than a day are pruned by the
    // reporting mutation itself.
    errorReports: defineTable({
      userId: v.string(),
      context: v.string(),
      message: v.string(),
      createdAt: v.number(),
    }).index("by_user_created", ["userId", "createdAt"]),

    // Atomic sequence counters (transaction references, receipt numbers,
    // membership-ID running numbers). Incremented server-side so two devices
    // can never mint the same number.
    counters: defineTable({
      name: v.string(),
      value: v.number(),
    }).index("by_name", ["name"]),

    // Google Drive connection state for the device-code flow. Two shapes live
    // here, told apart by `kind`:
    //   "pending" — a handshake in progress (the user is typing the code at
    //               google.com/device). Holds no secret worth stealing.
    //   "token"   — the refresh token Steward obtained, together with the OAuth
    //               client that issued it. SERVER-ONLY: no query returns it, and
    //               the collection is outside the synced data bridge, so it
    //               never reaches a browser.
    driveAuth: defineTable({
      kind: v.string(),
      deviceCode: v.optional(v.string()),
      userCode: v.optional(v.string()),
      expiresAt: v.optional(v.number()),
      interval: v.optional(v.number()),
      refreshToken: v.optional(v.string()),
      clientId: v.optional(v.string()),
      clientSecretKey: v.optional(v.string()),
      scopes: v.optional(v.string()),
      obtainedAt: v.optional(v.number()),
    }).index("by_kind", ["kind"]),

    // Web-push device subscriptions, one row per subscribed device. The
    // email is stored at subscribe time so the backend can link a device to
    // its member record (via accountLinkedEmail) when targeting reminders.
    pushSubscriptions: defineTable({
      userId: v.string(),
      email: v.optional(v.string()),
      endpoint: v.string(),
      p256dh: v.string(),
      auth: v.string(),
      userAgent: v.optional(v.string()),
      createdAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_endpoint", ["endpoint"]),

    // Per-user notification choices, one row per signed-in account. This is
    // who gets told about what — deliberately separate from a device
    // subscription, because email needs no device opt-in and one person may
    // have several devices. A missing row means "everything on", so muted
    // events are always an explicit choice.
    notificationPrefs: defineTable({
      userId: v.string(),
      email: v.optional(v.string()),
      events: v.any(),
      updatedAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_email", ["email"]),

    // One row per email handed to Brevo, keyed by Brevo's message id. The
    // audit entry starts as "accepted"; Brevo's delivery webhook updates this
    // row (and rebuilds its audit entry) when the message is actually
    // delivered, delayed or refused. Internal bookkeeping: no query returns
    // these rows directly.
    emailDeliveries: defineTable({
      messageId: v.string(),
      auditId: v.string(),
      source: v.string(),
      recipient: v.string(),
      email: v.string(),
      status: v.string(),
      event: v.optional(v.string()),
      error: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_message", ["messageId"])
      .index("by_audit", ["auditId"]),
  },
  {
    schemaValidation: false,
  },
);

export default schema;
