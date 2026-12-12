const CACHE = "chud-box-shell-v6";
const BASE = "/Chud-box/";
const SHELL = [
  BASE,
  `${BASE}index.html`,
  `${BASE}manifest.webmanifest`,
  `${BASE}icons/icon-192.png`,
  `${BASE}icons/icon-512.png`,
  `${BASE}chud/box/box_closed_idle.webp`,
  `${BASE}chud/box/box_shaking.jpg`,
  `${BASE}chud/box/box_open_burst.jpg`,
];

// Everything the app needs to open offline: the shell above, the built JS and CSS
// (their names change every build, so read them from index.html), the fonts the CSS
// points at, the chud list, and every chud's still. Clips stay online-only; offline,
// the box shakes with the still frames and each chud shows its picture.
async function precache() {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL);
  const extra = new Set();
  try {
    const html = await (await fetch(`${BASE}index.html`, { cache: "no-cache" })).text();
    for (const match of html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)) extra.add(match[1]);
    for (const url of [...extra]) {
      if (!url.endsWith(".css")) continue;
      const css = await (await fetch(url)).text();
      for (const font of css.matchAll(/url\((?:"|')?([^)"']+\.woff2)(?:"|')?\)/g)) {
        if (font[1].includes("latin") && !font[1].includes("-ext-")) extra.add(new URL(font[1], new URL(url, self.location.href)).pathname);
      }
    }
    const list = await (await fetch(`${BASE}chud/manifest.json`, { cache: "no-cache" })).json();
    extra.add(`${BASE}chud/manifest.json`);
    for (const chud of list.chuds ?? []) {
      if (typeof chud.thumbnail === "string") extra.add(`${BASE}chud/${chud.thumbnail.replace(/^\.\//, "")}`);
    }
  } catch {
    // Offline extras are a bonus; the shell above is enough to install.
  }
  await Promise.allSettled([...extra].map((url) => cache.add(url)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith(".mp4") || url.pathname.endsWith(".wav")) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        if (request.mode === "navigate") {
          const home = await caches.match(`${BASE}index.html`);
          if (home) return home;
        }
        return new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } });
      }),
  );
});
