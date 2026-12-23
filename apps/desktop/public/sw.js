/* global self, caches, fetch, Response, Headers, URL */
// Offline shell for the browser build (docs/32-browser-version.md). Network first: online, every
// request goes to the server as usual and a copy of the answer is kept; offline, the kept copy is
// served, so the app opens and plays the songs stored in the browser. Songs, takes and settings
// live in IndexedDB and localStorage, not here. Registered by src/main.ts, never in the desktop app.

const CACHE = 'fretline-shell-v1';
const STAMP = 'x-fretline-cached-at';
/** Hashed build files not fetched for this long are dropped (old builds), but only while online. */
const MAX_AGE_MS = 30 * 86_400_000;
/** Too big to keep a second copy of: the browser's HTTP cache has them, and they're optional. */
const SKIP = [/\/ort\//, /\.onnx$/, /\/licenses\//];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith('fretline-shell-') && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

async function stamped(response) {
  const headers = new Headers(response.headers);
  headers.set(STAMP, String(Date.now()));
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers });
}

async function prune(cache) {
  const now = Date.now();
  for (const req of await cache.keys()) {
    if (!new URL(req.url).pathname.includes('/assets/')) continue;
    const res = await cache.match(req);
    const at = Number(res?.headers.get(STAMP) ?? 0);
    if (now - at > MAX_AGE_MS) await cache.delete(req);
  }
}

async function handle(request, navigate) {
  const cache = await caches.open(CACHE);
  // Every page of the app is the same document: keep it under one key.
  const key = navigate ? new URL(self.registration.scope).href : request;
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') {
      await cache.put(key, await stamped(response.clone()));
      if (navigate) void prune(cache);
    }
    return response;
  } catch (e) {
    // The files are the same whoever asks: a `Vary: Origin` must not hide a copy the page fetched itself
    // (src/main.ts) from the script tag that needs it, which sends an Origin.
    const kept = await cache.match(key, { ignoreSearch: navigate, ignoreVary: true });
    if (kept) return kept;
    throw e;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Only this site's own files: the sync, accounts and sound pack servers are left alone.
  if (url.origin !== self.location.origin) return;
  if (SKIP.some((re) => re.test(url.pathname))) return;
  // Range requests (media seeking) can't be answered from a whole-file copy.
  if (request.headers.has('range')) return;
  event.respondWith(handle(request, request.mode === 'navigate'));
});
