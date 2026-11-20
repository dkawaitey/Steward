/**
 * Regression tests for member record normalization.
 *
 * A member record saved before the account-linking fields existed comes back
 * from the backend without them, so `accountLinkedEmail` is `undefined` at
 * runtime even though its type says `string | null`. Permission code guarded
 * with `!== null` and then called `.trim()` — which crashed the whole app on
 * load with "Cannot read properties of undefined (reading 'trim')". Normalizing
 * at the boundary keeps that class of bug out of every consumer.
 *
 * Run with: bun test src/lib/__tests__/member-normalize.test.ts
 */

import { describe, expect, it } from "bun:test";
import { normalizeMember } from "../member-normalize";
import type { Member } from "../db";

/** A record as older data actually arrives: link fields simply absent. */
function legacyMember(): Member {
  const base = {
    id: "m1",
    shepherdId: "MI-1607-2026-001",
    memberId: "MI-1607-2026-001",
    name: "Ama Serwaa",
    gender: "Female",
    phone: "024 000 0000",
    email: "ama@example.com",
    location: "Millison",
    className: "Millison",
    leadershipPosition: "Member",
    membershipStatus: "active",
    membershipDate: "2026-01-05",
    notes: "",
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    dirty: false,
    lastSyncedAt: null,
  };
  return base as unknown as Member;
}

describe("normalizeMember", () => {
  it("turns a missing link email into null, not undefined", () => {
    const row = normalizeMember(legacyMember());
    expect(row.accountLinkedEmail).toBeNull();
    expect(row.accountLinkedName).toBeNull();
    expect(row.accountLinkedAt).toBeNull();
  });

  it("keeps a real linked email intact", () => {
    const row = normalizeMember({
      ...legacyMember(),
      accountLinkedEmail: "leader@example.com",
      accountLinkedAt: 42,
    });
    expect(row.accountLinkedEmail).toBe("leader@example.com");
    expect(row.accountLinkedAt).toBe(42);
  });

  it("treats an empty link email as not linked", () => {
    const row = normalizeMember({
      ...legacyMember(),
      accountLinkedEmail: "",
    });
    expect(row.accountLinkedEmail).toBeNull();
  });

  it("coerces a missing alsoClassLeader flag to false", () => {
    expect(normalizeMember(legacyMember()).alsoClassLeader).toBe(false);
    expect(
      normalizeMember({ ...legacyMember(), alsoClassLeader: true })
        .alsoClassLeader,
    ).toBe(true);
  });

  it("never leaves a non-null value that would throw on .trim()", () => {
    const row = normalizeMember(legacyMember());
    expect(() => row.accountLinkedEmail?.trim()).not.toThrow();
    expect(row.accountLinkedEmail !== null).toBe(false);
  });
});
