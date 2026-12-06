// Offline support: keeps a copy of the app's own files so it opens without internet.
// Your weight data is NOT cached here (it lives in OneDrive + this browser's storage).
const CACHE = "wt-v2";
const ASSETS = [
  "./", "index.html", "css/style.css", "manifest.webmanifest",
  "js/app.js", "js/core.js", "js/store.js", "js/config.js",
  "vendor/msal-browser.min.js", "vendor/chart.umd.min.js", "vendor/chartjs-adapter-date-fns.bundle.min.js",
  "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png",
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Network first (so updates show up), falling back to the cached copy when offline.
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await Promise.race([fetch(req), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 5000))]);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      return (await cache.match(req, { ignoreSearch: true })) ||
             (req.mode === "navigate" ? cache.match("index.html") : Response.error());
    }
  })());
});
