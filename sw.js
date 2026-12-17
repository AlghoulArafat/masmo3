const CACHE = 'masmo3-v1';
const ASSETS = ["assets/fonts/cairo-400-ar.woff2", "assets/fonts/cairo-400-lat.woff2", "assets/fonts/cairo-600-ar.woff2", "assets/fonts/cairo-600-lat.woff2", "assets/fonts/cairo-700-ar.woff2", "assets/fonts/cairo-700-lat.woff2", "assets/fonts/cairo-900-ar.woff2", "assets/fonts/cairo-900-lat.woff2", "css/app.css", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "index.html", "js/app.js", "js/db.js", "js/ocr.js", "js/order.js", "js/parse.js", "js/reader.js", "js/settings.js", "js/state.js", "js/textfix.js", "js/tts.js", "js/ui.js", "manifest.webmanifest", "vendor/mammoth.browser.min.js", "vendor/pdfjs/pdf.min.mjs", "vendor/pdfjs/pdf.worker.min.mjs", "vendor/tesseract/core/tesseract-core-lstm.wasm.js", "vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js", "vendor/tesseract/core/tesseract-core-simd.wasm.js", "vendor/tesseract/core/tesseract-core.wasm.js", "vendor/tesseract/lang/ara.traineddata", "vendor/tesseract/lang/ara.traineddata.gz", "vendor/tesseract/tesseract.min.js", "vendor/tesseract/worker.min.js"];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    // نحمّل الملفات واحدة واحدة حتى لا يفشل التثبيت كله لو ملف واحد تعطّل
    await Promise.all(ASSETS.map(async u => {
      try { await c.add(new Request(u, { cache: 'reload' })); } catch (err) { }
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (!req.url.startsWith(self.location.origin)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req, { ignoreSearch: true });
    if (hit) {
      // تحديث في الخلفية
      fetch(req).then(r => { if (r && r.ok) c.put(req, r.clone()); }).catch(() => {});
      return hit;
    }
    try {
      const r = await fetch(req);
      if (r && r.ok && r.type === 'basic') c.put(req, r.clone());
      return r;
    } catch (err) {
      const idx = await c.match('index.html');
      if (req.mode === 'navigate' && idx) return idx;
      throw err;
    }
  })());
});
