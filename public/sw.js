/* Steward PWA service worker — network-first, offline fallback + push notifications. */
const CACHE = "steward-v8";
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

  // App shell navigations: serve the cached shell immediately and revalidate
  // it in the background. Opening the installed app then paints from disk
  // instead of waiting on the network for the HTML (the difference between an
  // instant launch and a slow one on a weak connection). A shell that is one
  // deploy behind is handled by main.tsx's lazyRoute: a missing hashed chunk
  // triggers a single reload onto the fresh bundle.
  if (request.mode === "navigate") {
    event.respondWith(
      caches.match("/index.html").then((cached) => {
        const network = fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((cache) => cache.put("/index.html", copy));
            }
            return response;
          })
          .catch(() => cached);
        return cached || network;
      }),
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
