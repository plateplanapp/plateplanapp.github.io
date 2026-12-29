// Lets Fork U open with no signal (dining hall basements!). Always asks the network first, so menus and
// updates are fresh, and falls back to the last copy this phone saw when the network is missing or very slow.
const CACHE = "forku-1", MAX = 80, SLOW = 5000;

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE), page = await fetch("./", { cache: "no-cache" }), html = await page.clone().text();
    await c.put(new URL("./", self.location).href, page);
    const files = [...html.matchAll(/(?:src|href)="([\w.-]+\.(?:js|css|png|webmanifest)(?:\?[^"]*)?)"/g)].map((m) => m[1]);
    await c.addAll(files);
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function save(req, res) {
  const c = await caches.open(CACHE); await c.put(req, res);
  const keys = await c.keys(); // oldest first, so old menus drop off
  const menus = keys.filter((k) => k.url.includes("/menus/"));
  for (const k of menus.slice(0, Math.max(0, menus.length - MAX))) await c.delete(k);
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const old = await caches.match(req, { ignoreSearch: req.mode === "navigate" });
    const net = fetch(req).then((res) => { if (res.ok) e.waitUntil(save(req, res.clone())); return res; });
    if (!old) return net;
    const slow = new Promise((r) => setTimeout(() => r(old), SLOW));
    return Promise.race([net.catch(() => old), slow]);
  })());
});
