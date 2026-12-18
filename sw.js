const CACHE = 'masmo3-v20';
const PREFIX = 'masmo3-';
const ASSETS = ["assets/fonts/cairo-400-ar.woff2", "assets/fonts/cairo-400-lat.woff2", "assets/fonts/cairo-600-ar.woff2", "assets/fonts/cairo-600-lat.woff2", "assets/fonts/cairo-700-ar.woff2", "assets/fonts/cairo-700-lat.woff2", "assets/fonts/cairo-900-ar.woff2", "assets/fonts/cairo-900-lat.woff2", "css/app.css", "data/ar-words.txt.gz", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "index.html", "js/app.js", "js/db.js", "js/lexicon.js", "js/ocr.js", "js/order.js", "js/parse.js", "js/pdftext.js", "js/reader.js", "js/settings.js", "js/speech.js", "js/state.js", "js/tafqit.js", "js/textfix.js", "js/tts.js", "js/ttscloud.js", "js/ui.js", "manifest.webmanifest", "vendor/mammoth.browser.min.js", "vendor/pdfjs/pdf.min.mjs", "vendor/pdfjs/pdf.worker.min.mjs", "vendor/tesseract/core/tesseract-core-lstm.wasm.js", "vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js", "vendor/tesseract/core/tesseract-core-simd.wasm.js", "vendor/tesseract/core/tesseract-core.wasm.js", "vendor/tesseract/lang/ara.traineddata", "vendor/tesseract/lang/ara.traineddata.gz", "vendor/tesseract/tesseract.min.js", "vendor/tesseract/worker.min.js"];

async function addWithRetry(c, u) {
  for (let i = 0; i < 3; i++) {
    try {
      const hit = await c.match(u, { ignoreSearch: true });
      if (hit) return true;
      const r = await fetch(new Request(u, { cache: 'reload' }));
      if (r && r.ok) { await c.put(u, r.clone()); return true; }
    } catch (err) { /* نحاول تاني */ }
    await new Promise(res => setTimeout(res, 250 * (i + 1)));
  }
  return false;
}

// الملفات الثقيلة (wasm وموديل OCR) تُخزَّن واحدة واحدة بعد الصغيرة،
// لأن التحميل المتوازي لملفات كبيرة كان بيفشل في بعض المتصفحات.
async function cacheAll(c, list) {
  const heavy = /(\.wasm\.js|traineddata(\.gz)?)$/;
  const small = list.filter(u => !heavy.test(u));
  const big = list.filter(u => heavy.test(u));
  for (const u of small) await addWithRetry(c, u);
  for (const u of big) await addWithRetry(c, u);
}

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await cacheAll(c, ASSETS);
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    // نمسح كاشات تطبيقنا فقط. أي تطبيق تاني على نفس الدومين له كاشاته الخاصة.
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// إكمال أي ملف ناقص بعد التثبيت (يُطلب من الصفحة)
self.addEventListener('message', e => {
  if (!e.data || e.data.type !== 'warm') return;
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    const missing = [];
    for (const u of ASSETS) if (!(await c.match(u, { ignoreSearch: true }))) missing.push(u);
    for (const u of missing) await addWithRetry(c, u);
    const left = [];
    for (const u of ASSETS) if (!(await c.match(u, { ignoreSearch: true }))) left.push(u);
    if (e.source) e.source.postMessage({ type: 'warmed', fixed: missing.length, left: left.length });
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
