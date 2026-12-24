const CACHE_NAME = "twogether-v2"; // bump whenever this file's caching logic changes, so installed
// clients drop the old (possibly incomplete) cache and rebuild a fresh one instead of reusing it.
const APP_SHELL = ["/", "/manifest.json"];

// Precaching just "/" isn't enough on its own for offline use right after installing: the
// page's hashed JS files still need their own request each, and those only get cached by the
// fetch handler below *after* they've actually been requested once. On a brand-new install,
// that first request happens before this service worker has finished installing, so if you
// go offline before a second online visit, those files were never cached and the page can't
// render at all — a blank screen instead of the app. Fetching "/" ourselves during install and
// pulling every script it references out of the HTML closes that gap in one pass.
async function precacheAppShell(cache) {
  await cache.addAll(APP_SHELL);
  try {
    const html = await (await fetch("/")).text();
    const scripts = new Set([...html.matchAll(/(?:src|href)="(\/_next\/[^"]+)"/g)].map((m) => m[1]));
    await Promise.all([...scripts].map((url) => cache.add(url).catch(() => {})));
  } catch {}
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then(precacheAppShell));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // Never cache API calls or non-GET requests — household data always comes from the network.
  if (url.pathname.startsWith("/api/") || event.request.method !== "GET") return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        // Nothing cached for this exact request — for a page navigation (opening the app,
        // not a sub-resource like a script), fall back to the cached shell itself instead of
        // the browser's own blank offline page, so the app at least loads and can show its
        // own "you're offline" state.
        if (event.request.mode === "navigate") {
          const shell = await caches.match("/");
          if (shell) return shell;
        }
        return Response.error();
      })
  );
});
