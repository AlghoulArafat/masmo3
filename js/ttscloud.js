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
      const raw = await bridgeTts(geminiUrl(opts.model), geminiHeaders(opts.key), geminiBody(text, voice), blobId);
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
