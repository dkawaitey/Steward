import { useSyncExternalStore } from "react";
import { registryFor, type CollectionName } from "@/lib/db";

export interface CollectionResult<T> {
  records: T[];
  loaded: boolean;
}

/** Reactive access to any Convex-backed collection (dues, submissions, …). */
export function useCollection<T>(name: CollectionName): CollectionResult<T> {
  const registry = registryFor<T>(name);
  const records = useSyncExternalStore(
    registry.subscribe,
    registry.getSnapshot,
    registry.getSnapshot,
  );
  const loaded = useSyncExternalStore(
    registry.subscribe,
    registry.getLoaded,
    registry.getLoaded,
  );
  return { records: records as T[], loaded };
}
