/* Сетевой загрузчик свежей сборки для опубликованной игры.
   GitHub Pages отдаёт HTML с max-age=600; навигационные запросы идут сначала в сеть
   с обходом HTTP-кэша, поэтому новая версия подхватывается сразу после публикации. */
const SHELL_CACHE = 'lesnoy-progon-shell-v09';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('lesnoy-progon-shell-') && k !== SHELL_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || event.request.mode !== 'navigate') return;
  event.respondWith(
    fetch(new Request(event.request.url, { cache: 'no-store' }))
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.put(event.request, copy)));
        }
        return response;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }).then((cached) => cached || caches.match('./')))
  );
});
