// Permite instalar la app y abrirla rápido. No guarda datos de asistencia:
// solo los archivos de la aplicación. Para fichar siempre hace falta internet.
const CACHE = "asistencia-v1";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  const fixed = url.pathname.startsWith("/_next/static/");
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(request);
    if (fixed && saved) return saved;
    try {
      const fresh = await fetch(request);
      if (fresh.ok && !fresh.redirected) await cache.put(request, fresh.clone());
      return fresh;
    } catch (error) {
      if (saved) return saved;
      throw error;
    }
  })());
});
