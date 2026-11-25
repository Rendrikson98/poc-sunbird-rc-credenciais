/* sw.js — service worker da Carteira Estudantil (PWA).
 *
 * Rede primeiro, cache como reserva: sempre carrega a versão mais nova da
 * carteira quando há conexão e só usa o cache para abrir offline. (Cache
 * primeiro faria o celular continuar abrindo uma versão antiga depois de
 * atualizações.) Chamadas de API (/api/*) e métodos não-GET nunca passam pelo
 * cache: o fluxo OID4VCI/OID4VP usa respostas dinâmicas e códigos de uso único.
 */
'use strict';

const CACHE = 'dpi-wallet-v3';
const ASSETS = [
  'wallet.html',
  'wallet.js',
  'i18n.js',
  'i18n-en.js',
  'jsQR.js',
  'manifest.json',
  'dpi-logo.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.pathname.startsWith('/api/') || url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp && resp.status === 200) {
          const copy = resp.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return resp;
      })
      .catch(() => caches.match(req))
  );
});
