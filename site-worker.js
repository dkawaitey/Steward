/**
 * Freebuff Sites entry for the Steward SPA.
 *
 * The app is a Vite build with client-side routes, so a request for
 * /dashboard/dues has no file of its own. Static assets are served first;
 * extension-less GET misses fall back to index.html so the client router can
 * take over. No Node APIs are used, so this runs unchanged in Workers.
 */
export default {
  async fetch(request, env) {
    const response = await env.ASSETS.fetch(request);
    if (response.status !== 404 || request.method !== "GET") return response;

    const { pathname } = new URL(request.url);
    if (pathname.includes(".")) return response;

    return env.ASSETS.fetch(
      new Request(new URL("/index.html", request.url), request),
    );
  },
};
