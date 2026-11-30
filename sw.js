/* 积极书房 Service Worker：让第二次打开走本地缓存，跨境线路慢也不怕 */
const VERSION = 'v16';
const SHELL = 'jingdu-shell-' + VERSION;
const RUNTIME = 'jingdu-rt-' + VERSION;

/* 应用外壳：体积很小，装一次就够。
   注意：不再预缓存 vendor 里的 PDF 引擎（1.4MB）——引擎改从国内 CDN 取，
   这里跟着一起下载只会抢首屏的带宽。CDN 万一全挂，回落本地文件时
   下面的运行时缓存会自动把它存下来。 */
const SHELL_FILES = [
  './',
  './index.html',
  './css/app.css',
  './js/quotes.js',
  './js/pdf-loader.js',
  './js/db.js',
  './js/store.js',
  './js/readtime.js',
  './js/ui.js',
  './js/shelf.js',
  './js/notes-page.js',
  './js/reader.js',
  './js/app.js',
  './icon.svg',
  './assets/mark.svg',
  './assets/logo.svg',
  './manifest.json',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(SHELL)
      .then(c => c.addAll(SHELL_FILES).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== SHELL && k !== RUNTIME).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  /* 页面导航：有缓存就先给（秒开），后台再去拿最新 HTML */
  if (req.mode === 'navigate') {
    e.respondWith(
      caches.match('./index.html', { ignoreSearch: true }).then(hit => {
        const net = fetch(req).then(res => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(SHELL).then(c => c.put('./index.html', copy)).catch(() => {});
          }
          return res;
        }).catch(() => hit);
        return hit || net;
      })
    );
    return;
  }

  /* 其余同源资源：先给缓存（秒开），后台顺手更新 */
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => {
      const net = fetch(req).then(res => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(RUNTIME).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
