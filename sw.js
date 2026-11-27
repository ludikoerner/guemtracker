// ============================================================================
// sw.js - Service Worker für Offline-Nutzung im Gym & schnelle GitHub-Updates
// ============================================================================

const CACHE_NAME = "gymlog-cache-v1";
const APP_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./exercises.js",
  "./db.js",
  "./app.js",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_ASSETS))
  );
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

// Network-First Strategie:
// 1. Wenn Netz da ist -> neueste Datei von GitHub laden & Cache aktualisieren
// 2. Wenn im Gym kein Empfang ist -> sofort aus dem lokalen Cache laden
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  if (event.request.url.includes("api.github.com")) return;

  event.respondWith(
    fetch(event.request)
      .then((networkRes) => {
        const copy = networkRes.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return networkRes;
      })
      .catch(() => caches.match(event.request))
  );
});
