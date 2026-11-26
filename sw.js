const pages = new Map();

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SET_PAGE') {
    pages.set(event.data.path, event.data.html);
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage({ ok: true });
    }
  }
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/tw/')) {
    const html = pages.get(url.pathname);
    if (html !== undefined) {
      event.respondWith(
        new Response(html, {
          headers: { 'Content-Type': 'text/html; charset=utf-8' }
        })
      );
    }
  }
});
