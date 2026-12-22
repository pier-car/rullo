/* Service worker: l'app si apre anche senza rete e si aggiorna da sola quando la rete c'è. */
const CACHE = 'rullo-v2.19';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (url.origin !== self.location.origin && !isFont) return;
  const put = res => { if (res && (res.ok || res.type === 'opaque')) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); } return res; };
  if (isFont) {                       // caratteri: prima la copia locale
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(put)));
    return;
  }
  // app: prima la rete (versione più recente), poi la copia locale. Con una rete che non risponde si aspettano al massimo 4 secondi.
  // Gli indirizzi con parametri (il ritorno da Strava) non si conservano.
  const net = fetch(req).then(res => url.search ? res : put(res));
  const local = () => caches.match(req, { ignoreSearch: true }).then(hit => hit || (req.mode === 'navigate' ? caches.match('index.html') : undefined));
  const late = new Promise(r => setTimeout(r, 4000)).then(local).then(hit => hit || net);
  e.respondWith(Promise.race([net, late]).catch(() => local().then(hit => hit || Response.error())));
});
