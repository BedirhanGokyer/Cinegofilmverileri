const PREFIX = "cinego-";
const SHELL = PREFIX + "shell-v2";
const DATA = PREFIX + "data-v2";
const IMAGES = PREFIX + "images-v2";
const ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./manifest.webmanifest",
  "./vendor/bootstrap.min.css",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];
const API_URLS = new Set([
  "https://api.tvmaze.com/shows?page=0",
  "https://ghibliapi.vercel.app/films",
]);

// Install: uygulama kabuğunu önbelleğe al, mümkünse API verilerini de önceden indir.
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const shellCache = await caches.open(SHELL);
      await shellCache.addAll(ASSETS);

      const dataCache = await caches.open(DATA);
      await Promise.allSettled(
        [...API_URLS].map(async (url) => {
          const response = await fetch(url);
          if (response.ok) {
            await dataCache.put(url, response.clone());
          }
        }),
      );
    })(),
  );
  self.skipWaiting();
});
// Activate: yalnızca bu uygulamanın eski sürüm depolarını sil.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(PREFIX) && ![SHELL, DATA, IMAGES].includes(key)) {
          await caches.delete(key);
        }
      }
      await self.clients.claim();
    })(),
  );
});

// Network-first: güncel API yanıtı; hata veya zaman aşımı olursa son başarılı yanıt.
async function networkFirst(request) {
  const cache = await caches.open(DATA);
  const key = request.url;
  const cached = await cache.match(key);

  const networkPromise = fetch(request).then(async (response) => {
    if (!response.ok) throw new Error("HTTP " + response.status);
    await cache.put(key, response.clone()).catch(() => {});
    return response;
  });
  networkPromise.catch(() => {});

  try {
    if (cached) {
      // Önbellekte veri varsa ağ yanıtını en fazla 5 sn bekle, yoksa önbellekten dön.
      return await Promise.race([
        networkPromise,
        new Promise((resolve) => setTimeout(() => resolve(cached), 5000)),
      ]);
    }
    return await networkPromise;
  } catch {
    return (
      cached ||
      new Response("[]", {
        status: 503,
        headers: { "Content-Type": "application/json" },
      })
    );
  }
}
// Cache-first: kabuk ve daha önce görülen afişler.
async function cacheFirst(request, name) {
  const cache = await caches.open(name);
  const cached = await cache.match(request, { ignoreSearch: name === SHELL });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok || response.type === "opaque") {
    try {
      await cache.put(request, response.clone());
      if (name === IMAGES) {
        const keys = await cache.keys();
        for (const old of keys.slice(0, Math.max(0, keys.length - 100))) {
          await cache.delete(old);
        }
      }
    } catch {
      /* Depolama doluysa ağ yanıtını yine göster. */
    }
  }
  return response;
}
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (API_URLS.has(url.href)) {
    event.respondWith(networkFirst(request));
  } else if (
    request.mode === "navigate" &&
    url.origin === self.location.origin
  ) {
    event.respondWith(
      caches
        .open(SHELL)
        .then((cache) => cache.match("./index.html"))
        .then((cached) => cached || fetch(request)),
    );
  } else if (url.origin === self.location.origin) {
    event.respondWith(
      cacheFirst(request, SHELL).catch(
        () => new Response("", { status: 503, statusText: "Offline" }),
      ),
    );
  } else if (request.destination === "image" && url.protocol === "https:") {
    event.respondWith(
      cacheFirst(request, IMAGES).catch(() =>
        caches
          .open(SHELL)
          .then((cache) => cache.match("./icons/icon-192.png")),
      ),
    );
  }
});
