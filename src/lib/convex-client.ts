import { ConvexReactClient } from "convex/react";

/**
 * The single Convex client for the whole app. main.tsx passes this same
 * instance to ConvexAuthProvider (so auth tokens land here) and the data
 * layer (src/lib/db.ts) uses it for every read/write — one client, one
 * auth state, one source of truth.
 */
/**
 * This project's deployment. The URL is public (it ships in every bundle).
 * It is fixed here instead of read from VITE_CONVEX_URL: host build settings
 * still carry the retired deployment URL, which would silently send a build
 * back to the old backend.
 */
const DEPLOYMENT_URL = "https://outstanding-goose-715.eu-west-1.convex.cloud";

export const convex = new ConvexReactClient(DEPLOYMENT_URL);
