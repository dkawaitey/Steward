import { useSyncExternalStore } from "react";
import {
  activeMembers,
  getFirstAdminLoadedSnapshot,
  getFirstAdminSnapshot,
  getLastSyncedSnapshot,
  getMembersLoadedSnapshot,
  getMembersSnapshot,
  subscribeFirstAdmin,
  subscribeMembers,
  type FirstAdminRecord,
  type Member,
} from "@/lib/db";

export function useMembers(): Member[] {
  const members = useSyncExternalStore(
    subscribeMembers,
    getMembersSnapshot,
    getMembersSnapshot,
  );
  return activeMembers(members);
}

/** All member records, including soft-deleted (for the recycle bin). */
export function useAllMembers(): Member[] {
  return useSyncExternalStore(
    subscribeMembers,
    getMembersSnapshot,
    getMembersSnapshot,
  ) as Member[];
}

export function useMembersLoaded(): boolean {
  return useSyncExternalStore(
    subscribeMembers,
    getMembersLoadedSnapshot,
    getMembersLoadedSnapshot,
  );
}

export function useLastSynced(): number | null {
  return useSyncExternalStore(
    subscribeMembers,
    getLastSyncedSnapshot,
    getLastSyncedSnapshot,
  );
}

/** The locally cached first-account (initial Administrator) record. */
export function useFirstAdmin(): FirstAdminRecord | null {
  return useSyncExternalStore(
    subscribeFirstAdmin,
    getFirstAdminSnapshot,
    getFirstAdminSnapshot,
  );
}

/** True once the first-account marker has been resolved from Convex. */
export function useFirstAdminLoaded(): boolean {
  return useSyncExternalStore(
    subscribeFirstAdmin,
    getFirstAdminLoadedSnapshot,
    getFirstAdminLoadedSnapshot,
  );
}
