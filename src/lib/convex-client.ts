import { ConvexReactClient } from "convex/react";

/**
 * The single Convex client for the whole app. main.tsx passes this same
 * instance to ConvexAuthProvider (so auth tokens land here) and the data
 * layer (src/lib/db.ts) uses it for every read/write — one client, one
 * auth state, one source of truth.
 */
export const convex = new ConvexReactClient(
  import.meta.env.VITE_CONVEX_URL as string,
);
