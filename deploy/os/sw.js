/*
 * Avenoris service worker.
 *
 * Scope: /os/ only. It caches the application shell so an installed app opens
 * with a real interface when the network is down. It never caches an API
 * response, an authenticated document, a session cookie or a provider reply.
 * Every API call stays network-only; a failed API call is shown as a failed
 * API call, never as stale private data.
 */
const VERSION = "avenoris-os-v26";
const SHELL = [
  "./",
  "./app.css",
  "./app.js",
  "./city3d.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-192.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./fonts/geist-latin.woff2",
  "./fonts/geist-mono-latin.woff2",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

function isCacheable(request, url) {
  if (request.method !== "GET") return false;
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith("/api/")) return false;
  if (url.pathname.startsWith("/dashboard")) return false;
  if (url.pathname.startsWith("/docs/")) return false;
  return url.pathname.startsWith("/os/");
}

async function networkFirst(request) {
  const cache = await caches.open(VERSION);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone()).catch(() => undefined);
    }
    return response;
  } catch (error) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === "navigate") {
      const shell = await cache.match("./", { ignoreSearch: true });
      if (shell) return shell;
    }
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(VERSION);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) cache.put(request, response.clone()).catch(() => undefined);
  return response;
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (!isCacheable(event.request, url)) return;
  const isAsset = /\.(?:css|js|woff2)$/.test(url.pathname);
  /* A navigation must ask the network first, or an installed app would keep
     serving the first HTML shell it ever cached after a new deployment. */
  const isNavigation = event.request.mode === "navigate";
  event.respondWith(
    isNavigation || isAsset ? networkFirst(event.request) : cacheFirst(event.request),
  );
});

/* Real Web Push from the Avenoris backend. The payload is rendered by the
   service worker, so the app does not need to be open for the notification to
   appear. A click focuses an existing Avenoris window when possible. */
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = String(data.title || "Avenoris").slice(0, 120);
  const options = {
    body: String(data.body || "").slice(0, 400),
    icon: "./icons/icon-192.png",
    badge: "./icons/favicon-32.png",
    tag: data.tag ? String(data.tag).slice(0, 120) : undefined,
    renotify: false,
    requireInteraction: data.severity === "critical",
    data: { url: data.url || "/os/", eventId: data.eventId || null },
  };
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options);
      /* Tell the server that this device really received the push. The server
         accepts the receipt only for this device's own business. */
      if (!data.eventId) return;
      try {
        const subscription = await self.registration.pushManager.getSubscription();
        if (!subscription) return;
        await fetch("/api/notifications/receipt", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ eventId: data.eventId, endpoint: subscription.endpoint }),
          keepalive: true,
        });
      } catch {
        /* A missed receipt only leaves the event at `sent`; it is never deleted. */
      }
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/os/", self.location.origin);
  /* The app marks this event read after it verifies the session. A service
     worker cannot read the CSRF token, so it never mutates the inbox itself. */
  if (event.notification.data?.eventId) {
    target.searchParams.set("notification", String(event.notification.data.eventId));
  }
  const href = target.toString();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.startsWith(self.location.origin) && "focus" in client) {
          client.navigate(href).catch(() => undefined);
          return client.focus();
        }
      }
      return self.clients.openWindow(href);
    }),
  );
});
