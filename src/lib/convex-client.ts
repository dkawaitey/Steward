import { ConvexReactClient } from "convex/react";

/**
 * The single Convex client for the whole app. main.tsx passes this same
 * instance to ConvexAuthProvider (so auth tokens land here) and the data
 * layer (src/lib/db.ts) uses it for every read/write — one client, one
 * auth state, one source of truth.
 */
/**
 * This project's deployment. The URL is public (it ships in every bundle) and
 * is kept here as the fallback so a build never silently ends up with an
 * undefined or placeholder backend when VITE_CONVEX_URL is not set — which is
 * exactly what happens on a clean rebuild. Override with VITE_CONVEX_URL for
 * a different deployment.
 */
const DEPLOYMENT_URL = "https://kindred-alpaca-982.eu-west-1.convex.cloud";

export const convex = new ConvexReactClient(
  (import.meta.env.VITE_CONVEX_URL as string | undefined) || DEPLOYMENT_URL,
);
