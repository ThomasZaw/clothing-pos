// Keeps a copy of the app, so the shop can open when the internet is down.
// The newest file wins when there is internet. The copy is only used when there is not.
const CACHE = 'zx-pos-1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(keepAll()));

async function keepAll() {
  for (const key of await caches.keys()) if (key.startsWith('zx-pos-') && key !== CACHE) await caches.delete(key);
  await clients.claim();
  const cache = await caches.open(CACHE);
  const files = await (await fetch('files.json')).json();
  await cache.addAll(files);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith(newest(request));
});

async function newest(request) {
  const cache = await caches.open(CACHE);
  try {
    const answer = await fetch(request);
    if (answer.ok) cache.put(request, answer.clone());
    return answer;
  } catch {
    return (await cache.match(request, { ignoreSearch: true })) ?? Response.error();
  }
}
