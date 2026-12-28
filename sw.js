// sw.js
// Lets the app open without internet. It always tries the newest version
// first and falls back to the saved copy when offline.

const CACHE = "family-tree-v22";
const FILES = ["./", "index.html", "styles.css", "app.js", "store.js", "layout.js", "chart.js", "ui.js", "backup.js", "edit.js", "undo.js", "fold.js", "kin.js", "find.js", "search.js", "finder.js", "branch.js", "link.js", "lines.js", "manifest.webmanifest", "icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("family-tree-v") && k !== CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  const isNav = e.request.mode === "navigate" || url.pathname.endsWith("/") || url.pathname.endsWith("/index.html");
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res && res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, isNav ? { ignoreSearch: true } : undefined)
        .then((hit) => hit || (isNav ? caches.match("./index.html", { ignoreSearch: true }) : undefined)))
  );
});
