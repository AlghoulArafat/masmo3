// الصوت السحابي عبر Gemini TTS، مع عدّاد استهلاك معلوماتي وتحضير صوت أوفلاين لكل مستند.
import { db } from './db.js';

export const CHUNK_MAX = 400;

// موديلات الصوت بالترتيب: الأول هو المجرَّب الآن، والبقية بدائل عند 400/404/429
export const TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts'];
export const GEMINI_MODEL = TTS_MODELS[0];
let ttsModel = null;
let lastDiag = null;

export function lastAttempt() { return lastDiag; }

// آخر محاولة محفوظة أيضًا، لتظهر بعد إعادة التشغيل
export async function lastAttemptStored() {
  if (lastDiag) return lastDiag;
  try { const r = await db.get('meta', 'cloudDiag'); return r || null; } catch (e) { return null; }
}

async function rememberDiag(d) {
  lastDiag = d;
  try { await db.put('meta', { k: 'cloudDiag', ...d }); } catch (e) {}
}

export function diagText(d) {
  const rec = d || lastDiag;
  if (!rec) return 'لا توجد محاولة سحابية بعد. تأكد أن الصوت السحابي مفعّل وأن المفتاح محفوظ.';
  const when = rec.at ? new Date(rec.at).toLocaleString('ar-EG') : '—';
  return [
    'مسموع — تقرير تشخيص الصوت السحابي',
    'الموديل: ' + (rec.model || '—'),
    'كود HTTP: ' + (rec.status != null ? rec.status : '—'),
    'رد جوجل: ' + (rec.message ? String(rec.message).replace(/\s+/g, ' ').slice(0, 300) : '—'),
    'التشكيل: ' + (rec.tashkeel ? 'تم' : 'لم يتم'),
    'المدة: ' + (rec.ms != null ? (rec.ms / 1000).toFixed(1) + ' ثانية' : '—'),
    'الوقت: ' + when,
  ].join('\n');
}

/** تقرير كامل: المحاولة الأخيرة (من الذاكرة أو المخزّن) + حالة الإعدادات. */
export async function diagReport(settings = {}) {
  const rec = await lastAttemptStored();
  const parts = [diagText(rec || null)];
  parts.push('');
  parts.push('— حالة الإعدادات —');
  parts.push('الصوت السحابي: ' + (settings.cloudOn ? 'مفعّل' : 'متوقف'));
  parts.push('المفتاح: ' + (settings.cloudKey ? 'محفوظ ' + maskKey(settings.cloudKey) : 'غير محفوظ'));
  parts.push('الموافقة: ' + (settings.cloudConsent ? 'مقبولة' : 'غير مقبولة'));
  parts.push('الموديل المسجل: ' + (ttsModel || (rec && rec.model) || '—'));
  try {
    const cs = await cacheStats();
    parts.push('المقاطع المحفوظة: ' + cs.count + ' (' + (cs.bytes / (1024 * 1024)).toFixed(1) + ' ميجا)');
    parts.push('تشغيل من الكاش: ' + cs.hits);
  } catch (e) {}
  return parts.join('\n');
}

// الصوتان المتاحان: الاسم العربي للمستخدم، واسم الموديل في الكود.
export const CLOUD_VOICES = [
  { id: 'Kore', label: 'صوت نسائي', gender: 'female' },
  { id: 'Alnilam', label: 'صوت رجالي', gender: 'male' },
];

export const DEFAULT_VOICE = 'Kore';

export const PROVIDERS = {
  gemini: { id: 'gemini', label: 'Gemini TTS', needsKey: true, voice: 'Kore' },
};

// ── العدّاد الشهري ───────────────────────────────────────────
export function monthKey(d = new Date()) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

export function usageFromRecord(rec, month = monthKey()) {
  const used = rec && rec.month === month ? Math.max(0, rec.used | 0) : 0;
  return { month, used };
}

// عدّاد استهلاك معلوماتي فقط — لا حد ولا منع
export async function usageState() {
  let rec = null;
  try { rec = await db.get('meta', 'cloudQuota'); } catch (e) { rec = null; }
  return usageFromRecord(rec, monthKey());
}

// يزيد الاستهلاك ويرجّع الحالة الجديدة. لا يتجاوز الحد.
export async function addUsage(chars) {
  const month = monthKey();
  const cur = await usageState();
  const next = { month, used: cur.used + Math.max(0, chars | 0) };
  await db.put('meta', { k: 'cloudQuota', ...next });
  return usageFromRecord(next, month);
}

export function renewalDate(d = new Date()) {
  const n = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  return n;
}

// ── تقسيم النص لمقاطع ────────────────────────────────────────
export function splitForCloud(text, max = CHUNK_MAX) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = clean.split(/(?<=[.!؟؛:])\s+/);
  const out = [];
  let cur = '';
  for (const s of sentences) {
    if (s.length > max) {
      if (cur) { out.push(cur); cur = ''; }
      let part = '';
      for (const w of s.split(/\s+/)) {
        if (part.length + w.length + 1 > max && part) { out.push(part); part = w; }
        else part = part ? part + ' ' + w : w;
      }
      if (part) out.push(part);
      continue;
    }
    if (cur.length + s.length + 1 > max && cur) { out.push(cur); cur = s; }
    else cur = cur ? cur + ' ' + s : s;
  }
  if (cur) out.push(cur);
  return out;
}

// ── نداء الجسر الأصلي ────────────────────────────────────────
let seq = 0;
const pending = new Map();
if (typeof window !== 'undefined') {
  window.__cloudEvent = (id, status, path, err) => {
    const rec = pending.get(id);
    if (!rec) return;
    pending.delete(id);
    if (status === 200 && path) { rec.resolve({ status, path }); return; }
    const e = new Error(err || ('HTTP ' + status));
    e.status = status;
    const m = /retry_after=(\d+)/i.exec(err || '');
    if (m) e.retryAfter = Number(m[1]);
    if (status === 429) e.code = 'rate_limited';
    rec.reject(e);
  };
}

let ttsSeq = 0;
const ttsPending = new Map();
if (typeof window !== 'undefined' && !window.__cloudTtsEvent) {
  window.__cloudTtsEvent = (id, status, payload, err) => {
    const rec = ttsPending.get(id);
    if (!rec) return;
    ttsPending.delete(id);
    if (status === 200 && payload) rec.resolve(payload);
    else {
      const e = new Error(err || ('HTTP ' + status));
      e.status = status;
      const m = /retry_after=(\d+)/i.exec(err || '');
      if (m) e.retryAfter = Number(m[1]);
      if (status === 429) e.code = 'rate_limited';
      rec.reject(e);
    }
  };
}

// ── نداء نصّي عبر الجسر (تشكيل أو اختبار مفتاح) ──────────────
let textSeq = 0;
const textPending = new Map();
if (typeof window !== 'undefined' && !window.__cloudTextEvent) {
  window.__cloudTextEvent = (id, status, body) => {
    const rec = textPending.get(id);
    if (!rec) return;
    textPending.delete(id);
    if (status === 200) { rec.resolve(body); return; }
    const e = new Error('HTTP ' + status);
    e.status = status;
    const m = /retry_after=(\d+)/i.exec(body || '');
    if (m) e.retryAfter = Number(m[1]);
    if (status === 429) e.code = 'rate_limited';
    rec.reject(e);
  };
}

function bridgeText(url, headers, body, timeoutMs = 8000) {
  const bridge = typeof window !== 'undefined' ? window.AndroidTTS : null;
  if (!bridge || typeof bridge.cloudText !== 'function') return Promise.reject(new Error('cloud_unavailable'));
  const id = 't' + (++textSeq);
  return new Promise((resolve, reject) => {
    textPending.set(id, { resolve, reject });
    setTimeout(() => { if (textPending.has(id)) { textPending.delete(id); reject(new Error('cloud_timeout')); } }, timeoutMs);
    try { bridge.cloudText(id, url, JSON.stringify(headers), body); } catch (e) { textPending.delete(id); reject(e); }
  });
}

// ── التشكيل قبل الإرسال ─────────────────────────────────────
// التشكيل بنصّ صارم. الموديلات تُجرّب بالترتيب لأن قائمة المتاح تتغيّر.
export const TASHKEEL_MODELS = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.5-flash'];
export const TASHKEEL_MODEL = TASHKEEL_MODELS[0];
let tashkModel = null;

const TASHKEEL_RULES = [
  'أضف التشكيل الكامل إلى النص العربي التالي.',
  'لا تغيّر أي كلمة، ولا تحذف كلمة أو تضيف كلمة، ولا تغيّر ترتيب الحروف.',
  'لا تلمس الروابط والبريد الإلكتروني والأكواد وأرقام الصفحات والأرقام اللاتينية.',
  'أعد النص نفسه مشكولًا فقط في الحقل text، دون شرح أو تعليق.',
].join(' ');

export function tashkeelBody(text) {
  return JSON.stringify({
    systemInstruction: { parts: [{ text: TASHKEEL_RULES }] },
    contents: [{ parts: [{ text: String(text || '') }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: { text: { type: 'STRING' } },
        required: ['text'],
      },
    },
  });
}

const HARAKAT = /[\u064B-\u0652\u0670\u0640]/;

export function countHarakat(text) {
  const m = String(text || '').match(/[\u064B-\u0652\u0670]/g);
  return m ? m.length : 0;
}

function tashkKey(text) {
  let h = 2166136261;
  const s = String(text || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return 'tshk:' + h.toString(36);
}

export async function tashkeelCached(text) {
  try { const r = await db.get('meta', tashkKey(text)); return r && r.text ? r.text : null; } catch (e) { return null; }
}

async function tashkeelStore(text, shaped) {
  try { await db.put('meta', { k: tashkKey(text), text: shaped }); } catch (e) {}
}

/** يعيد النص مشكولًا أو null عند أي فشل. لا يوقف القراءة أبدًا. */
export async function tashkeelText(text, key) {
  const src = String(text || '');
  if (!src || !key) return null;
  const cached = await tashkeelCached(src);
  if (cached) return cached;
  try {
    const raw = await bridgeText(geminiUrl(tashkModel || TASHKEEL_MODEL), geminiHeaders(key), tashkeelBody(src), 8000);
    const data = JSON.parse(raw);
    const parts = (data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
    const body = parts.map(x => x.text || '').join('').trim();
    if (!body) return null;
    let shaped = '';
    try { shaped = (JSON.parse(body).text || '').trim(); } catch (e) { shaped = ''; }
    if (!shaped) return null;
    // حماية: نرفض أي نص تغيّر حجمه كثيرًا، فالتشكيل لا يغيّر الكلمات
    const diff = Math.abs(shaped.length - src.length);
    if (diff > Math.max(40, src.length * 0.3)) return null;
    if (countHarakat(shaped) <= countHarakat(src)) return null;
    await tashkeelStore(src, shaped);
    return shaped;
  } catch (e) {
    // موديل متقاعد؟ نجرّب التالي مرة واحدة ونحفظ الذي يعمل
    if (e && (e.status === 404 || e.status === 400)) {
      const idx = TASHKEEL_MODELS.indexOf(tashkModel || TASHKEEL_MODEL);
      const next = TASHKEEL_MODELS[idx + 1];
      if (next) {
        tashkModel = next;
        return tashkeelText(src, key);
      }
    }
    return null;
  }
}

/** فحص مفتاح: نداء صغير حقيقي. */
export async function testKey(key) {
  const raw = await bridgeText(geminiUrl(tashkModel || TASHKEEL_MODEL), geminiHeaders(key), tashkeelBody('اختبار المفتاح'), 8000);
  if (!raw) throw new Error('empty_response');
  return true;
}

/** أول أربع حروف وآخر أربع، والباقي نقاط. */
export function maskKey(k) {
  const s = String(k || '');
  if (s.length <= 10) return s ? '•'.repeat(s.length) : '';
  return s.slice(0, 4) + '••••••' + s.slice(-4);
}

function bridgeTts(url, headers, body, name, timeoutMs = 95000) {
  const bridge = typeof window !== 'undefined' ? window.AndroidTTS : null;
  if (!bridge || typeof bridge.cloudTts !== 'function') return Promise.reject(new Error('cloud_unavailable'));
  const id = 'g' + (++ttsSeq);
  return new Promise((resolve, reject) => {
    ttsPending.set(id, { resolve, reject });
    const startedAt = Date.now();
    setTimeout(() => {
      if (ttsPending.has(id)) {
        ttsPending.delete(id);
        const e = new Error('cloud_timeout');
        e.elapsedMs = Date.now() - startedAt;
        reject(e);
      }
    }, timeoutMs);
    try { bridge.cloudTts(id, url, JSON.stringify(headers), body, name); }
    catch (e) { ttsPending.delete(id); reject(e); }
  });
}

// ── بناء الطلب ───────────────────────────────────────────────
export function geminiUrl(model = GEMINI_MODEL) {
  return 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
}

export function geminiHeaders(key) {
  return { 'x-goog-api-key': key, 'Content-Type': 'application/json' };
}

export function geminiBody(text, voice = 'Kore') {
  return JSON.stringify({
    contents: [{ parts: [{ text: String(text || '') }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
    },
  });
}

export function cloudUrl(fileName) {
  if (typeof location === 'undefined') return fileName;
  return location.origin + '/cloud/' + fileName;
}

// ── كاش الصوت الدائم ────────────────────────────────────────
export const CACHE_MAX_BYTES = 200 * 1024 * 1024;
const CACHE_IDX = 'cloudCache';
let cacheHits = 0;

async function cacheIndex() {
  try { const r = await db.get('meta', CACHE_IDX); return (r && r.items) ? r.items : {}; } catch (e) { return {}; }
}
async function saveIndex(items) {
  try { await db.put('meta', { k: CACHE_IDX, items }); } catch (e) {}
}

export function cacheKeyOf(docId, segIdx, chunkIdx, voice, model, tashk) {
  return [docId || '-', segIdx | 0, chunkIdx | 0, voice || '-', model || '-', tashk ? 't' : 'n'].join(':');
}

function bridgeDelete(name) {
  try {
    const b = window.AndroidTTS;
    if (b && typeof b.deleteCloud === 'function') b.deleteCloud(name);
  } catch (e) {}
}

async function evictIfNeeded(items) {
  const keys = Object.keys(items);
  let total = keys.reduce((n, k) => n + (items[k].bytes || 0), 0);
  if (total <= CACHE_MAX_BYTES) return;
  keys.sort((a, b) => (items[a].at || 0) - (items[b].at || 0));
  for (const k of keys) {
    if (total <= CACHE_MAX_BYTES) break;
    const it = items[k];
    bridgeDelete(it.file);
    total -= (it.bytes || 0);
    delete items[k];
  }
}

export async function cacheLookup(key) {
  const items = await cacheIndex();
  return items[key] || null;
}

async function cacheStore(key, rec) {
  const items = await cacheIndex();
  items[key] = rec;
  await evictIfNeeded(items);
  await saveIndex(items);
}

export async function cacheStats() {
  const items = await cacheIndex();
  const keys = Object.keys(items);
  const bytes = keys.reduce((n, k) => n + (items[k].bytes || 0), 0);
  return { count: keys.length, bytes, hits: cacheHits };
}

export async function clearCache() {
  const items = await cacheIndex();
  for (const k of Object.keys(items)) bridgeDelete(items[k].file);
  await saveIndex({});
}

export async function clearDocCache(docId) {
  const items = await cacheIndex();
  const prefix = (docId || '-') + ':';
  for (const k of Object.keys(items)) {
    if (k.indexOf(prefix) === 0) { bridgeDelete(items[k].file); delete items[k]; }
  }
  await saveIndex(items);
}

// ── التحويل ──────────────────────────────────────────────────
// يرجع { blobId, bytes, chars }
let modelLoaded = false;
async function ensureModel() {
  if (ttsModel || modelLoaded) return;
  modelLoaded = true;
  try { const r = await db.get('meta', 'cloudModel'); if (r && r.model) ttsModel = r.model; } catch (e) {}
}

export async function synthesize(text, opts = {}) {
  await ensureModel();
  const provider = opts.provider || 'gemini';
  const voice = opts.voice || PROVIDERS[provider].voice;
  const chars = String(text || '').length;
  if (!chars) throw new Error('empty_text');

  const take = chars;

  const blobId = opts.blobId || ('cloud-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8));
  const fileName = blobId + '.mp3';

  if (provider === 'gemini') {
    if (!opts.key) throw new Error('missing_key');
    if (opts.cacheKey) {
      const hit = await cacheLookup(opts.cacheKey);
      if (hit && hit.file) {
        cacheHits++;
        return { blobId, fileName: hit.file, url: cloudUrl(hit.file), chars: take, cached: true, model: hit.model };
      }
    }
    try {
      const bridge = window.AndroidTTS;
      if (!bridge || typeof bridge.cloudTts !== 'function') throw new Error('cloud_unavailable');
      let spoken = text;
      let shapedOk = false;
      if (opts.tashkeel !== false) {
        const shaped = await tashkeelText(text, opts.key);
        if (shaped) { spoken = shaped; shapedOk = true; }
      }
      // نجرب الموديلات بالترتيب: بعضها يرفض المقاطع القصيرة، والحصة قد تنفد على واحد فقط
      const order = opts.model ? [opts.model] : TTS_MODELS;
      const start = Math.max(0, order.indexOf(ttsModel || order[0]));
      let lastErr = null;
      for (let i = start; i < order.length; i++) {
        const model = order[i];
        const callStart = Date.now();
        try {
          const raw = await bridgeTts(geminiUrl(model), geminiHeaders(opts.key), geminiBody(spoken, voice), blobId, 95000);
          const meta = JSON.parse(raw);
          ttsModel = model;
          await rememberDiag({ model, status: 200, message: '', tashkeel: shapedOk, at: Date.now(), ms: Date.now() - callStart });
          try { await db.put('meta', { k: 'cloudModel', model }); } catch (e) {}
          if (opts.cacheKey) {
            await cacheStore(opts.cacheKey, { file: meta.file, bytes: meta.m4aBytes || 0, at: Date.now(), model });
          }
          await addUsage(take);
          return { blobId, fileName: meta.file, url: cloudUrl(meta.file), chars: take, m4aBytes: meta.m4aBytes, pcmBytes: meta.pcmBytes, model };
        } catch (e) {
          lastErr = e;
          const took = Date.now() - callStart;
          const msg = (e.message === 'cloud_timeout')
            ? ('cloud_timeout بعد ' + Math.round(took / 1000) + ' ثانية')
            : (e.message || '').slice(0, 300);
          await rememberDiag({ model, status: e.status || 0, message: msg, tashkeel: shapedOk, at: Date.now(), ms: took });
          const retriable = e.status === 400 || e.status === 404 || e.status === 429 || e.status === 500 || e.status === 502 || e.status === 503 || e.status === 504;
          if (!retriable) throw e;
        }
      }
      throw lastErr || new Error('cloud_failed');
    } catch (e) {
      // 429 = تجاوز معدل الطلبات (أو حصة) — لا نستنتج انتهاء الشهر من كود الرد
      if (e.code === 'rate_limited') {
        const err = new Error('rate_limited');
        err.code = 'rate_limited';
        err.retryAfter = e.retryAfter;
        throw err;
      }
      throw e;
    }
  } else {
    throw new Error('provider_unsupported');
  }

  await addUsage(take);
  return { blobId, fileName, url: cloudUrl(fileName), chars: take };
}

// ── تحضير الصوت لمستند ───────────────────────────────────────
export function manifestKey(docId) { return 'cloud:' + docId; }

export async function getManifest(docId) {
  try { return await db.get('meta', manifestKey(docId)); } catch (e) { return null; }
}

export function chunkKey(text) {
  let h = 5381;
  const s = String(text || '');
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return 'c' + h.toString(36);
}

export function estimateBytes(chars) {
  // 48 كيلوبت/ث ≈ ٦ كيلوبايت للثانية، ومعدل النطق ≈ ١٣ حرفًا للثانية
  return Math.round((chars / 13) * 6000);
}

export function nextMissing(manifest, total) {
  if (!manifest || !manifest.parts) return 0;
  for (let i = 0; i < total; i++) {
    const p = manifest.parts[i];
    if (!p || !p.done) return i;
  }
  return total;
}

// يبني قائمة المقاطع ويحفظها في manifest قبل البدء (حتى يُستكمل بعد الانقطاع)
export async function prepareManifest(docId, text) {
  const chunks = splitForCloud(text);
  const manifest = {
    k: manifestKey(docId),
    docId,
    createdAt: Date.now(),
    chars: chunks.reduce((a, c) => a + c.length, 0),
    total: chunks.length,
    parts: chunks.map((c, i) => ({ i, chars: c.length, text: c, done: false })),
  };
  await db.put('meta', manifest);
  return manifest;
}

export function backoffMs(attempt) {
  return [2000, 6000, 18000][Math.min(attempt, 2)];
}
