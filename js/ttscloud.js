// الصوت السحابي عبر Gemini TTS، مع عدّاد استهلاك معلوماتي وتحضير صوت أوفلاين لكل مستند.
import { db } from './db.js';

export const CHUNK_MAX = 1500;

export const GEMINI_MODEL = 'gemini-2.5-flash-preview-tts';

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

function bridgeText(url, headers, body) {
  const bridge = typeof window !== 'undefined' ? window.AndroidTTS : null;
  if (!bridge || typeof bridge.cloudText !== 'function') return Promise.reject(new Error('cloud_unavailable'));
  const id = 't' + (++textSeq);
  return new Promise((resolve, reject) => {
    textPending.set(id, { resolve, reject });
    setTimeout(() => { if (textPending.has(id)) { textPending.delete(id); reject(new Error('cloud_timeout')); } }, 90000);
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
    const raw = await bridgeText(geminiUrl(tashkModel || TASHKEEL_MODEL), geminiHeaders(key), tashkeelBody(src));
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
  const raw = await bridgeText(geminiUrl(tashkModel || TASHKEEL_MODEL), geminiHeaders(key), tashkeelBody('اختبار المفتاح'));
  if (!raw) throw new Error('empty_response');
  return true;
}

/** أول أربع حروف وآخر أربع، والباقي نقاط. */
export function maskKey(k) {
  const s = String(k || '');
  if (s.length <= 10) return s ? '•'.repeat(s.length) : '';
  return s.slice(0, 4) + '••••••' + s.slice(-4);
}

function bridgeTts(url, headers, body, name) {
  const bridge = typeof window !== 'undefined' ? window.AndroidTTS : null;
  if (!bridge || typeof bridge.cloudTts !== 'function') return Promise.reject(new Error('cloud_unavailable'));
  const id = 'g' + (++ttsSeq);
  return new Promise((resolve, reject) => {
    ttsPending.set(id, { resolve, reject });
    setTimeout(() => { if (ttsPending.has(id)) { ttsPending.delete(id); reject(new Error('cloud_timeout')); } }, 180000);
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

// ── التحويل ──────────────────────────────────────────────────
// يرجع { blobId, bytes, chars }
export async function synthesize(text, opts = {}) {
  const provider = opts.provider || 'gemini';
  const voice = opts.voice || PROVIDERS[provider].voice;
  const chars = String(text || '').length;
  if (!chars) throw new Error('empty_text');

  const take = chars;

  const blobId = opts.blobId || ('cloud-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8));
  const fileName = blobId + '.mp3';

  if (provider === 'gemini') {
    if (!opts.key) throw new Error('missing_key');
    try {
      const bridge = window.AndroidTTS;
      if (!bridge || typeof bridge.cloudTts !== 'function') throw new Error('cloud_unavailable');
      let spoken = text;
      if (opts.tashkeel !== false) {
        const shaped = await tashkeelText(text, opts.key);
        if (shaped) spoken = shaped;
      }
      const raw = await bridgeTts(geminiUrl(opts.model), geminiHeaders(opts.key), geminiBody(spoken, voice), blobId);
      const meta = JSON.parse(raw);
      await addUsage(take);
      return { blobId, fileName: meta.file, url: cloudUrl(meta.file), chars: take, m4aBytes: meta.m4aBytes, pcmBytes: meta.pcmBytes };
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
