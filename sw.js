/* CRM Irrigação · Gestão (administrador + escritório) — service worker: guarda a "casca" do app para abrir sem internet.
   Os dados (visitas, negócios) NUNCA passam por aqui: o app fala direto com o servidor e guarda a última cópia no próprio aparelho. */
const VERSAO = 'crm-admin-1.2.0';
const ARQUIVOS = ['./', './index.html', './style.css', './logic.js', './app.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', (ev) => {
  ev.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSAO).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

/* Rede primeiro (pega a versão nova assim que publicada); sem rede, usa a cópia guardada. Só o mesmo domínio, só GET. */
self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  ev.respondWith(
    fetch(req, { cache: 'no-cache' }).then((resp) => {
      if (resp && resp.ok) { const copia = resp.clone(); caches.open(VERSAO).then((c) => c.put(req, copia)); }
      return resp;
    }).catch(() => caches.match(req).then((c) => c || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error())))
  );
});
