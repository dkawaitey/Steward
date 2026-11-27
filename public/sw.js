/* Steward PWA service worker — network-first, offline fallback + push notifications. */
const CACHE = "steward-v9";
const CORE = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable.svg",
  "/sidebar-logo.png",
  "/sidebarr-logo.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // Cache each entry independently: one missing/renamed asset must never
      // fail the whole install, or a stale previous worker would stay in
      // control forever and keep serving an old bundle.
      .then((cache) =>
        Promise.all(
          CORE.map((url) =>
            cache.add(url).catch((error) => {
              console.warn("[steward] precache skipped:", url, error);
            }),
          ),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // App shell navigations: network first, cache only as the offline fallback.
  // Serving the cached shell first meant an installed app could boot an old
  // HTML file (and therefore old hashed bundles) for a whole launch after a
  // deploy, which looks like a fix "not working" on the phone. Online launches
  // now always get the current shell; offline launches still open from cache.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (response.ok) {
            const copy = response.clone();
            try {
              const cache = await caches.open(CACHE);
              await cache.put("/index.html", copy);
            } catch {
              // A failed cache write must never block the live page.
            }
          }
          return response;
        })
        .catch(() =>
          caches
            .match("/index.html")
            .then((cached) => cached || caches.match("/")),
        ),
    );
    return;
  }

  // Static assets: cache-as-you-browse (stale-while-revalidate).
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});

/* ------------------------------------------------------------------ */
/* Push notifications                                                  */
/* ------------------------------------------------------------------ */

self.addEventListener("push", (event) => {
  let data = { title: "Steward", body: "", url: "/" };
  if (event.data) {
    try {
      const parsed = event.data.json();
      data = {
        title: parsed.title || "Steward",
        body: parsed.body || "",
        url: parsed.url || "/",
      };
    } catch {
      data = { title: "Steward", body: event.data.text(), url: "/" };
    }
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: data.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(
      (clients) => {
        for (const client of clients) {
          if ("focus" in client) {
            try {
              client.navigate(url);
            } catch {
              // navigate is only available on same-origin windows
            }
            return client.focus();
          }
        }
        return self.clients.openWindow(url);
      },
    ),
  );
});
