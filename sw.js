/* sw.js — app do vendedor 2.2.0. REDE PRIMEIRO: com sinal, o aparelho abre sempre a versão publicada no GitHub;
 * sem sinal (ou com a rede lenta demais), abre a última cópia guardada no aparelho.
 * Até a 2.1.0 era "cache primeiro" e o celular podia ficar preso numa versão antiga. Troque a VERSAO a cada nova versão do app. */
const VERSAO = 'crm-copasul-2.2.0';
const ARQUIVOS = ['./', './index.html', './style.css', './funil.css', './logic.js', './app.js', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];
const ESPERA_REDE_MS = 4000; // rede fraca no campo: depois disso abre a cópia guardada (e a rede continua atualizando a cópia)

self.addEventListener('install', (e) => {
  // um arquivo que falhar não trava a atualização: fica a cópia anterior dele
  e.waitUntil(caches.open(VERSAO).then((c) => Promise.all(ARQUIVOS.map((a) => fetch(new Request(a, { cache: 'reload' }))
    .then((r) => (r && r.ok ? c.put(a, r) : Promise.reject(new Error('falhou'))))
    .catch(() => caches.match(a).then((velho) => (velho ? c.put(a, velho) : null)))))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSAO).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // o recebedor (script.google.com) nunca passa por aqui
  // endereço que o GitHub redireciona (pasta sem "/" no fim): o próprio navegador resolve
  if (req.mode === 'navigate' && !/\/$|\.html?$/.test(url.pathname)) return;
  url.search = ''; url.hash = ''; // nada da configuração vai para o servidor nem fica guardado
  const guardada = () => caches.match(url.href, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : null));
  const rede = fetch(url.href, { cache: 'no-store', credentials: 'same-origin' }).then((resp) => {
    if (!resp || !resp.ok || resp.type !== 'basic') return resp;
    const copia = resp.clone();
    return caches.open(VERSAO).then((c) => c.put(url.href, copia)).then(() => resp, () => resp);
  });
  e.waitUntil(rede.catch(() => null));
  e.respondWith(new Promise((resolve) => {
    let feito = false;
    const entregar = (r) => { if (!feito && r) { feito = true; resolve(r); } };
    const t = setTimeout(() => { guardada().then(entregar); }, ESPERA_REDE_MS);
    rede.then((resp) => {
      if (resp && resp.ok) { clearTimeout(t); entregar(resp); return; }
      guardada().then((hit) => { clearTimeout(t); entregar(hit || resp || Response.error()); });
    }, () => {
      guardada().then((hit) => { clearTimeout(t); entregar(hit || Response.error()); });
    });
  }));
});
