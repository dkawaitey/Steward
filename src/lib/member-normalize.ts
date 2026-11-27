import type { Member } from "./db";

/**
 * Normalise a member record as it enters the app.
 *
 * Records written before a field existed come back without it, so a missing
 * nullable field is `undefined` at runtime even though the type says `null`.
 * That difference matters: code that guards with `field !== null` would treat
 * `undefined` as "linked" and then throw on `.trim()`. Folding `undefined`
 * (and empty strings) into `null` here means every consumer can trust the
 * declared shape.
 */
export function normalizeMember(row: Member): Member {
  return {
    ...row,
    accountLinkedEmail:
      typeof row.accountLinkedEmail === "string" && row.accountLinkedEmail
        ? row.accountLinkedEmail
        : null,
    accountLinkedName:
      typeof row.accountLinkedName === "string" && row.accountLinkedName
        ? row.accountLinkedName
        : null,
    accountLinkedAt:
      typeof row.accountLinkedAt === "number" ? row.accountLinkedAt : null,
    alsoClassLeader: row.alsoClassLeader === true,
    membershipStatusManual: row.membershipStatusManual === true,
    duesStartPeriod:
      typeof row.duesStartPeriod === "string" && row.duesStartPeriod
        ? row.duesStartPeriod
        : null,
  };
}
