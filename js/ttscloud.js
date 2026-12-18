// الصوت السحابي عبر Gemini TTS، مع عدّاد استهلاك معلوماتي وتحضير صوت أوفلاين لكل مستند.
import { db } from './db.js';
import { APP_VERSION, S } from './state.js';
import { arNum, arDecimal } from './textfix.js';

export const CHUNK_MAX = 1800;      // السقف الافتراضي للمقاطع السحابية (سقف الإدخال ٨١٩٢ توكن)
export const CHUNK_MIN = 400;       // أقل سقف ننزل إليه لو الخدمة رفضت الطويل
export const FIRST_CHUNK = 90;      // أول مقطع قصير لبدء سريع
// مايكروسوفت: الطلب الواحد بيتأخر ثوانيَ معدودة لكل ٣٠٠ حرف، فالمقاطع أقصر حتى يبدأ الصوت سريعًا.
export const MS_CHUNK = 300;        // مقطع القراءة الحية
export const MS_PREFETCH = 900;     // مقطع تحضير المستند كاملًا

export async function chunkMaxLearned() {
  try { const r = await db.get('meta', 'chunkMax'); return (r && r.max) || CHUNK_MAX; } catch (e) { return CHUNK_MAX; }
}

export async function learnChunkMax(max) {
  try {
    const m = Math.max(CHUNK_MIN, Math.floor(max));
    await db.put('meta', { k: 'chunkMax', max: m, at: Date.now() });
    return m;
  } catch (e) { return CHUNK_MAX; }
}

// ── عدّاد الحصة اليومية لكل موديل ────────────────────────────
export const QUOTA_LIMIT = 10;
const QUOTA_KEY = 'cloudQuotaByModel';

// يوم الحصة يبدأ ١٠ صباحًا بتوقيت القاهرة (منتصف ليل المحيط الهادي)
export function quotaDayKey(now = new Date()) {
  try {
    const shifted = new Date(now.getTime() - 10 * 3600 * 1000);
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(shifted);
  } catch (e) {
    return new Date(now.getTime() - 10 * 3600 * 1000).toISOString().slice(0, 10);
  }
}

// بصمة قصيرة للمفتاح: مفتاح جديد = مشروع جديد = حصة جديدة، فالعدّاد يبدأ من صفر
export function keyFingerprint(key) {
  const s = String(key || '');
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return 'k' + h.toString(36);
}

function currentKeyFp() {
  try { return keyFingerprint((S.settings && S.settings.cloudKey) || ''); } catch (e) { return 'k0'; }
}

export async function quotaState() {
  const day = quotaDayKey();
  const fp = currentKeyFp();
  let rec = null;
  try { rec = await db.get('meta', QUOTA_KEY); } catch (e) { rec = null; }
  const sameDay = rec && rec.day === day && (rec.fp || 'k0') === fp;
  const models = (sameDay && rec.models) ? rec.models : {};
  const used = {};
  let totalUsed = 0, totalLeft = 0;
  for (const m of TTS_MODELS) {
    const u = Math.min(QUOTA_LIMIT, Math.max(0, Number(models[m] && models[m].used) || 0));
    used[m] = u;
    totalUsed += u;
    totalLeft += Math.max(0, QUOTA_LIMIT - u);
  }
  return { day, used, totalUsed, totalLeft, limit: QUOTA_LIMIT, models: TTS_MODELS };
}

export async function bumpQuota(model) {
  const day = quotaDayKey();
  const fp = currentKeyFp();
  try {
    let rec = await db.get('meta', QUOTA_KEY);
    if (!rec || rec.day !== day || (rec.fp || 'k0') !== fp) rec = { k: QUOTA_KEY, day, fp, models: {} };
    const cur = rec.models[model] || { used: 0 };
    rec.models[model] = { used: (cur.used || 0) + 1, at: Date.now() };
    await db.put('meta', rec);
  } catch (e) {}
}

export async function markQuotaExhausted(model) {
  const day = quotaDayKey();
  const fp = currentKeyFp();
  try {
    let rec = await db.get('meta', QUOTA_KEY);
    if (!rec || rec.day !== day || (rec.fp || 'k0') !== fp) rec = { k: QUOTA_KEY, day, fp, models: {} };
    rec.models[model] = { used: QUOTA_LIMIT, at: Date.now(), exhausted: true };
    await db.put('meta', rec);
  } catch (e) {}
}

// تقدير الصفحات المتبقية: صفحة عربية ≈ ١٣٠٠ حرف
export function pagesFromRequests(reqs, charsPerRequest = CHUNK_MAX, charsPerPage = 1300) {
  const chars = Math.max(0, reqs) * charsPerRequest;
  return Math.floor(chars / charsPerPage);
}
// سقف الجسر من ناحية JS: أعلى من حارس Java (٤٠ ثانية) ليكون الحارس هو من يسجّل المرحلة
export const BRIDGE_TIMEOUT_MS = 48000;

// موديلات الصوت بالترتيب: الأول هو المجرَّب الآن، والبقية بدائل عند 400/404/429
export const TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
export const GEMINI_MODEL = TTS_MODELS[0];
let ttsModel = null;
let lastDiag = null;

export function lastAttempt() { return lastDiag; }

// آخر محاولة محفوظة أيضًا، لتظهر بعد إعادة التشغيل
export async function lastAttemptStored() {
  if (lastDiag) return lastDiag;
  try { const r = await db.get('meta', 'cloudDiag'); return r || null; } catch (e) { return null; }
}

// يمسح سجلات الإصدارات الأقدم حتى لا تختلط بسجلات الإصدار الحالي
export async function migrateDiag() {
  try {
    const r = await db.get('meta', 'cloudDiag');
    if (r && r.ver !== APP_VERSION) {
      await db.del('meta', 'cloudDiag');
      await db.del('meta', 'cloudDiagLog');
      await db.del('meta', 'cloudProbe');
      lastDiag = null;
    }
  } catch (e) {}
}

async function rememberDiag(d) {
  d = { ...d, ver: APP_VERSION };
  lastDiag = d;
  try { await db.put('meta', { k: 'cloudDiag', ...d }); } catch (e) {}
  try {
    const r = await db.get('meta', 'cloudDiagLog');
    const log = (r && Array.isArray(r.items)) ? r.items : [];
    log.unshift({
      model: d.model || '',
      status: d.status,
      stage: d.stage || '',
      ms: d.ms,
      tashkeel: !!d.tashkeel,
      message: String(d.message || '').slice(0, 200),
      quota: d.quota || '',
      chars: d.chars || 0,
      ver: APP_VERSION,
      at: d.at,
    });
    await db.put('meta', { k: 'cloudDiagLog', items: log.slice(0, 5) });
  } catch (e) {}
}

// ملخّص الجلسة: يكتبه المشغّل عند كل فشل أو نجاح
let sessionInfo = null;
export function setSessionInfo(o) { sessionInfo = o || null; }
export function getSessionInfo() { return sessionInfo; }

function androidVersion() {
  try {
    const m = /Android\s+([0-9.]+)/.exec((typeof navigator !== 'undefined' && navigator.userAgent) || '');
    return m ? m[1] : '—';
  } catch (e) { return '—'; }
}

function networkKind() {
  try {
    const c = typeof navigator !== 'undefined' && (navigator.connection || navigator.mozConnection);
    return c && c.effectiveType ? c.effectiveType : '—';
  } catch (e) { return '—'; }
}

// مدد مستقلة لكل مرحلة: من بدايتها إلى نهايتها، وليست تراكمية من t0
const STAGE_PAIRS = [
  ['dns_start', 'dns_done', 'تحليل الاسم'],
  ['connect_start', 'connect_done', 'فتح الاتصال'],
  ['tls_start', 'tls_done', 'تبادل TLS'],
  ['send_start', 'send_done', 'إرسال الجسم'],
  ['waiting_response', 'response_headers', 'انتظار الرد'],
  ['reading_body', 'body_read', 'قراءة الرد'],
  ['parsed', 'pcm_ready', 'فك الصوت'],
  ['pcm_ready', 'encoded', 'تحويل الصوت'],
];

export function stageDurations(ms) {
  const t = ms || {};
  const out = [];
  let prev = 0;
  for (const [a, b, label] of STAGE_PAIRS) {
    if (t[b] == null) continue;
    const from = t[a] != null ? t[a] : prev;
    const d = Math.max(0, t[b] - from);
    out.push({ label, ms: d, from, to: t[b] });
    prev = t[b];
  }
  return { parts: out, covered: prev };
}

const L = '\u200e'; // علامة اتجاه: تحمي النص اللاتيني داخل سطر عربي
const rtl = (s) => L + String(s == null ? '' : s) + L;

function stageAr(stage) {
  const m = {
    start: 'لم يبدأ',
    dns_start: 'تحليل الاسم',
    dns_done: 'انتهى تحليل الاسم',
    connect_start: 'فتح الاتصال',
    connect_done: 'تم الاتصال',
    tls_start: 'تبادل TLS',
    tls_done: 'تم TLS',
    send_start: 'إرسال الجسم',
    send_done: 'أُرسل الجسم',
    waiting_response: 'انتظار الرد',
    response_headers: 'وصلت ترويسات الرد',
    reading_body: 'قراءة الرد',
    body_read: 'اكتمل الرد',
    parsed: 'فُهم الرد',
    pcm_ready: 'فُكّ الصوت',
    encoded: 'حُوّل الصوت',
    error_body_read: 'قراءة رسالة الخطأ',
    watchdog_40s: 'الحارس بعد ٤٠ ثانية',
    watchdog_20s: 'الحارس بعد ٢٠ ثانية',
  };
  return m[stage] || stage || '—';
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
  const parts = [];
  parts.push('مسموع — تقرير تشخيص الصوت السحابي');
  parts.push('الإصدار: ' + arNum(APP_VERSION || '—'));
  parts.push('أندرويد: ' + arNum(androidVersion()) + '، الشبكة: ' + rtl(networkKind()));
  const pg = await lastPing();
  parts.push('الجسر: ' + (!pg ? 'لم يُفحص بعد' : (pg.ok ? 'شغال' : 'لا يرد' + (pg.err ? ' (' + rtl(pg.err) + ')' : ''))));
  parts.push('');
  parts.push('— آخر المحاولات —');
  let log = [];
  try { const r = await db.get('meta', 'cloudDiagLog'); log = (r && Array.isArray(r.items)) ? r.items : []; } catch (e) {}
  if (!log.length && rec) log = [rec];
  if (!log.length) parts.push('لا توجد محاولة سحابية بعد.');
  const ORD = ['الأولى', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة'];
  log.slice(0, 5).forEach((a, i) => {
    parts.push('المحاولة ' + (ORD[i] || String(i + 1)));
    parts.push('  الموديل: ' + rtl(a.model || '—'));
    parts.push('  كود HTTP: ' + (a.status != null ? arNum(a.status) : '—'));
    parts.push('  المرحلة: ' + (a.stage ? stageAr(a.stage) + ' (' + rtl(a.stage) + ')' : '—'));
    parts.push('  الحروف: ' + arNum(a.chars || 0));
    parts.push('  المدة: ' + (a.ms != null ? arDecimal(a.ms / 1000, 1) + ' ثانية' : '—'));
    parts.push('  التشكيل: ' + (a.tashkeel ? 'تم' : 'لم يتم'));
    if (a.quota) parts.push('  الحصة: ' + (a.quota === 'day' ? 'يومية' : a.quota === 'minute' ? 'بالدقيقة' : 'غير معروفة'));
    parts.push('  الرسالة: ' + rtl(a.message ? String(a.message).replace(/\s+/g, ' ').slice(0, 200) : '—'));
    if (a.ver && a.ver !== APP_VERSION) parts.push('  ملاحظة: محاولة من إصدار أقدم (' + arNum(a.ver) + ')');
  });
  parts.push('');
  parts.push('— فحص الاتصال —');
  const pr = await lastProbe();
  if (!pr) parts.push('لم يُجرَّ فحص الاتصال بعد.');
  else {
    const dd = pr.diag || {};
    parts.push('النتيجة: ' + (pr.status === 200 ? 'ناجح' : 'فاشل'));
    parts.push('كود HTTP: ' + (pr.status != null ? arNum(pr.status) : '—'));
    parts.push('المرحلة: ' + (dd.stage ? stageAr(dd.stage) + ' (' + rtl(dd.stage) + ')' : '—'));
    parts.push('الإجمالي: ' + (dd.totalMs != null ? arNum(dd.totalMs) + ' مللي' : '—'));
    stageDurations(dd.ms).parts.forEach(x => parts.push('  ' + x.label + ': ' + arNum(x.ms) + ' مللي'));
    parts.push('الرسالة: ' + rtl(pr.body || '—'));
    parts.push('الوقت: ' + (pr.at ? new Date(pr.at).toLocaleString('ar-EG') : '—'));
    if (pr.ver && pr.ver !== APP_VERSION) parts.push('ملاحظة: هذا الفحص من إصدار أقدم (' + arNum(pr.ver) + ').');
  }
  parts.push('');
  parts.push('— الجلسة —');
  const ss = sessionInfo;
  if (!ss) parts.push('لا توجد جلسة قراءة سحابية بعد.');
  else {
    parts.push('المقطع: ' + (ss.chunk != null ? arNum(ss.chunk + 1) : '—'));
    parts.push('الحروف: ' + arNum(ss.chars || 0));
    parts.push('الانتظار: ' + (ss.waitedMs != null ? arDecimal(ss.waitedMs / 1000, 1) + ' ثانية' : '—'));
    parts.push('السبب: ' + rtl(ss.reason || '—'));
    parts.push('الموديلات المجرَّبة: ' + ((ss.models && ss.models.length) ? ss.models.map(rtl).join('، ') : '—'));
    parts.push('التحويل لصوت الجهاز: ' + (ss.fellBack ? 'نعم' : 'لا'));
  }
  parts.push('');
  parts.push('— مراحل آخر محاولة —');
  if (rec && rec.trace) {
    const { parts: sp, covered } = stageDurations(rec.trace);
    if (sp.length) {
      sp.forEach(x => parts.push('  ' + x.label + ': ' + arNum(x.ms) + ' مللي'));
      const sum = sp.reduce((n, x) => n + x.ms, 0);
      parts.push('  مجموع المراحل: ' + arNum(sum) + ' مللي، وآخر مرحلة عند ' + arNum(covered) + ' مللي من البداية');
    } else parts.push('  —');
    parts.push('  جسم الطلب: ' + arNum(rec.bodyBytes || 0) + ' بايت');
    parts.push('  المضيف: ' + rtl(rec.host || '—'));
    parts.push('  رد متدفق: لا');
  } else parts.push('  — لا توجد تفاصيل مراحل لهذه المحاولة (سجل من إصدار أقدم أو محاولة بلا جسر).');
  parts.push('');
  parts.push('— الحصة اليومية —');
  const qs = await quotaState();
  parts.push('اليوم (من ١٠ صباحًا بتوقيت القاهرة): ' + rtl(qs.day));
  qs.models.forEach(m => parts.push('  ' + rtl(m) + ': ' + arNum(qs.used[m] || 0) + ' من ' + arNum(qs.limit)));
  parts.push('المتبقي: ' + arNum(qs.totalLeft) + ' طلب، ويكفي حوالي ' + arNum(pagesFromRequests(qs.totalLeft)) + ' صفحة بمقاطع ' + arNum(CHUNK_MAX) + ' حرف.');
  parts.push('');
  parts.push('— حالة الإعدادات —');
  parts.push('الصوت السحابي: ' + (settings.cloudOn ? 'مفعّل' : 'متوقف'));
  parts.push('المفتاح: ' + (settings.cloudKey ? 'محفوظ ' + rtl(maskKey(settings.cloudKey)) : 'غير محفوظ'));
  parts.push('الموافقة: ' + (settings.cloudConsent ? 'مقبولة' : 'غير مقبولة'));
  parts.push('الموديل المسجل: ' + rtl(ttsModel || (rec && rec.model) || '—'));
  try {
    const cs = await cacheStats();
    parts.push('المقاطع المحفوظة: ' + arNum(cs.count) + ' (' + arDecimal(cs.bytes / (1024 * 1024), 1) + ' ميجا)');
    parts.push('تشغيل من الكاش: ' + arNum(cs.hits));
  } catch (e) {}
  return parts.join('\n');
}

// ── فحص الاتصال: GET صغير على قائمة الموديلات من داخل التطبيق ──
let probeSeq = 0;
const probePending = new Map();
if (typeof window !== 'undefined' && !window.__cloudProbeEvent) {
  window.__cloudProbeEvent = (id, status, body) => {
    const rec = probePending.get(id);
    if (!rec) return;
    probePending.delete(id);
    const parsed = parseBridgePayload(body);
    const out = { status, diag: parsed.diag, body: parsed.body };
    rememberProbe(out);
    rec.resolve(out);
  };
}

const PROBE_KEY = 'cloudProbe';

// اختبار حياة للجسر: بلا شبكة. إن فشل هذا الاختبار فلا معنى لأي فشل شبكة بعده
export async function pingBridge() {
  const bridge = typeof window !== 'undefined' ? window.AndroidTTS : null;
  let ok = false, err = '';
  try {
    if (bridge && typeof bridge.ping === 'function') ok = bridge.ping() === 'pong';
    else err = 'لا توجد دالة ping في الجسر';
  } catch (e) { ok = false; err = String((e && e.message) || e); }
  try { await db.put('meta', { k: 'bridgePing', ok, err, at: Date.now(), ver: APP_VERSION }); } catch (e) {}
  return { ok, err };
}

export async function lastPing() {
  try { return (await db.get('meta', 'bridgePing')) || null; } catch (e) { return null; }
}

export async function rememberProbe(res) {
  try {
    await db.put('meta', {
      k: PROBE_KEY,
      at: Date.now(),
      ver: APP_VERSION,
      status: res && res.status != null ? res.status : 0,
      diag: (res && res.diag) || null,
      body: String((res && res.body) || '').slice(0, 300),
    });
  } catch (e) {}
}

export async function lastProbe() {
  try { const r = await db.get('meta', PROBE_KEY); return r || null; } catch (e) { return null; }
}

// سبب مفهوم لنتيجة فحص الاتصال، من الشاشة مباشرة
export function probeReasonAr(res) {
  if (!res) return 'تعذّر — لم يصل رد من الفحص.';
  const d = res.diag || {};
  const st = d.stage || '';
  if (res.status === 200) return '';
  if (st === 'watchdog_20s') return 'تعذّر — انتهت المهلة قبل وصول أي رد.';
  if (st === 'probe_timeout') return 'تعذّر — لم يرجع الجسر أي نتيجة.';
  if (st === 'dns_start') return 'تعذّر — تحليل الاسم (DNS) فشل.';
  if (st === 'dns_done' || st === 'connect_start') return 'تعذّر — فتح الاتصال فشل.';
  if (st === 'connect_done' || st === 'tls_start') return 'تعذّر — تبادل TLS فشل.';
  if (st === 'tls_done' || st === 'send_start') return 'تعذّر — إرسال الطلب فشل.';
  if (st === 'waiting_response') return 'تعذّر — انتهت المهلة عند انتظار الرد.';
  if (st === 'reading_body') return 'تعذّر — قراءة الرد انقطعت.';
  if (res.status === 401 || res.status === 403) return 'تعذّر — المفتاح مرفوض (HTTP ' + res.status + ').';
  if (res.status === 404) return 'تعذّر — العنوان غير موجود (HTTP 404).';
  if (res.status >= 500) return 'تعذّر — الخدمة رجّعت خطأ ' + res.status + '.';
  if (!res.status) return 'تعذّر — لا يوجد رد من الشبكة.';
  return 'تعذّر — كود HTTP ' + res.status + '.';
}

export function probeService(key) {
  const bridge = typeof window !== 'undefined' ? window.AndroidTTS : null;
  if (!bridge || typeof bridge.cloudProbe !== 'function') return Promise.reject(new Error('cloud_unavailable'));
  const id = 'p' + (++probeSeq);
  return new Promise((resolve, reject) => {
    probePending.set(id, { resolve, reject });
    setTimeout(() => {
      if (probePending.has(id)) {
        probePending.delete(id);
        rememberProbe({ status: 0, diag: { stage: 'probe_timeout' }, body: 'probe_timeout' });
        reject(new Error('probe_timeout'));
      }
    }, 25000);
    try { bridge.cloudProbe(id, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', JSON.stringify({ 'x-goog-api-key': key })); }
    catch (e) { probePending.delete(id); reject(e); }
  });
}

export function probeSummaryAr(res) {
  if (!res) return 'لم يصل نتيجة.';
  const d = res.diag || {};
  const { parts } = stageDurations(d.ms);
  const bits = parts.map(x => x.label + ' ' + arNum(x.ms) + ' مللي');
  const head = res.status === 200
    ? 'الاتصال ناجح. الحالة ' + arNum(200) + '.'
    : 'فشل الاتصال. الحالة ' + arNum(res.status) + '، والمرحلة ' + stageAr(d.stage) + (d.stage ? ' (' + rtl(d.stage) + ')' : '') + '.';
  const total = d.totalMs != null ? ' الإجمالي ' + arNum(d.totalMs) + ' مللي.' : '';
  const sum = parts.reduce((n, x) => n + x.ms, 0);
  const tail = parts.length ? ' ' + bits.join('، ') + '. مجموع المراحل ' + arNum(sum) + ' مللي من الإجمالي.' : '';
  return head + total + tail;
}

// الصوتان المتاحان: الاسم العربي للمستخدم، واسم الموديل في الكود.
export const CLOUD_VOICES = [
  { id: 'Kore', label: 'صوت نسائي', gender: 'female' },
  { id: 'Alnilam', label: 'صوت رجالي', gender: 'male' },
];

export const DEFAULT_VOICE = 'Kore';

// أصوات مايكروسوفت العربية، كما تعرضها قائمة الخدمة نفسها.
export const MICROSOFT_VOICES = [
  { id: 'ar-SA-HamedNeural', label: 'حامد — فصحى سعودية', gender: 'male' },
  { id: 'ar-SA-ZariyahNeural', label: 'زارية — فصحى سعودية', gender: 'female' },
  { id: 'ar-EG-ShakirNeural', label: 'شاكر — مصرية', gender: 'male' },
  { id: 'ar-EG-SalmaNeural', label: 'سلمى — مصرية', gender: 'female' },
  { id: 'ar-AE-HamdanNeural', label: 'حمدان — إماراتية', gender: 'male' },
  { id: 'ar-AE-FatimaNeural', label: 'فاطمة — إماراتية', gender: 'female' },
];
export const MICROSOFT_DEFAULT_VOICE = 'ar-SA-HamedNeural';

export const PROVIDERS = {
  microsoft: { id: 'microsoft', label: 'مايكروسوفت', needsKey: false, voice: MICROSOFT_DEFAULT_VOICE },
  gemini: { id: 'gemini', label: 'Gemini', needsKey: true, voice: 'Kore' },
};

// المزوّد الافتراضي مايكروسوفت، وأي قيمة غريبة ترجع إليه.
export function providerOf(settings = {}) {
  return PROVIDERS[settings.cloudProvider] ? settings.cloudProvider : 'microsoft';
}

// الصوت المختار للمزوّد الحالي، مع تصحيح أي قيمة قديمة أو غير صالحة.
export function voiceOf(settings = {}) {
  if (providerOf(settings) === 'microsoft') {
    const v = String(settings.cloudVoice || '');
    return MICROSOFT_VOICES.some(x => x.id === v) ? v : MICROSOFT_DEFAULT_VOICE;
  }
  return settings.cloudVoice === 'Alnilam' ? 'Alnilam' : 'Kore';
}

// سرعة القراءة (٠٫٥–٢) إلى prosody rate بالنسبة المئوية.
export function edgeRatePercent(rate) {
  const r = Math.max(0.5, Math.min(2, +rate || 1));
  return Math.round((r - 1) * 100);
}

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

// ── فك ترويسة التشخيص القادمة من الجسر ─────────────────────
// الجسر يبعت سطرًا أوله "@diag " فيه JSON بالمراحل، وبعده جسم الرد كما هو.
export function parseBridgePayload(s) {
  const str = String(s == null ? '' : s);
  if (str.slice(0, 6) !== '@diag ') return { diag: null, body: str };
  const nl = str.indexOf('\n');
  const head = nl === -1 ? str.slice(6) : str.slice(6, nl);
  const body = nl === -1 ? '' : str.slice(nl + 1);
  let diag = null;
  try { diag = JSON.parse(head); } catch (e) { diag = null; }
  return { diag, body };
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
    const parsed = parseBridgePayload(err);
    const e = new Error(parsed.body || ('HTTP ' + status));
    e.status = status;
    e.diag = parsed.diag;
    const m = /retry_after=(\d+)/i.exec(parsed.body || '');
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
      const parsed = parseBridgePayload(err);
      const e = new Error(parsed.body || ('HTTP ' + status));
      e.status = status;
      e.diag = parsed.diag;
      const m = /retry_after=(\d+)/i.exec(parsed.body || '');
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
    if (status === 200) { rec.resolve(parseBridgePayload(body).body); return; }
    const parsed = parseBridgePayload(body);
    const e = new Error('HTTP ' + status);
    e.status = status;
    e.diag = parsed.diag;
    const m = /retry_after=(\d+)/i.exec(parsed.body || '');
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

function bridgeTts(url, headers, body, name, timeoutMs = BRIDGE_TIMEOUT_MS) {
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
        e.status = 0;
        e.elapsedMs = Date.now() - startedAt;
        reject(e);
      }
    }, timeoutMs);
    try { bridge.cloudTts(id, url, JSON.stringify(headers), body, name); }
    catch (e) { ttsPending.delete(id); reject(e); }
  });
}

function bridgeEdge(voice, text, ratePct, name, timeoutMs = 70000) {
  const bridge = typeof window !== 'undefined' ? window.AndroidTTS : null;
  if (!bridge || typeof bridge.edgeTts !== 'function') return Promise.reject(new Error('cloud_unavailable'));
  const id = 'e' + (++ttsSeq);
  return new Promise((resolve, reject) => {
    ttsPending.set(id, { resolve, reject });
    const startedAt = Date.now();
    setTimeout(() => {
      if (ttsPending.has(id)) {
        ttsPending.delete(id);
        const e = new Error('edge_timeout');
        e.status = 0;
        e.elapsedMs = Date.now() - startedAt;
        reject(e);
      }
    }, timeoutMs);
    try { bridge.edgeTts(id, voice, text, ratePct, name); }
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

export function cacheKeyOf(docId, segIdx, chunkIdx, voice, model, tashk, rate) {
  return [docId || '-', segIdx | 0, chunkIdx | 0, voice || '-', model || '-', tashk ? 't' : 'n', rate ? 'r' + Math.round(rate * 100) : '-'].join(':');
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
  const synthStart = Date.now();
  await ensureModel();
  const provider = PROVIDERS[opts.provider] ? opts.provider : 'microsoft';
  const voice = opts.voice || PROVIDERS[provider].voice;
  const chars = String(text || '').length;
  if (!chars) throw new Error('empty_text');

  const take = chars;

  const blobId = opts.blobId || ('cloud-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8));
  const fileName = blobId + '.mp3';

  if (provider === 'microsoft') {
    // مايكروسوفت: بلا مفتاح وبلا حساب. الجسر يفتح WebSocket ويكتب mp3 في مجلد الصوت.
    const edgeVoice = voice || MICROSOFT_DEFAULT_VOICE;
    const ratePct = edgeRatePercent(opts.rate);
    const model = 'edge:' + edgeVoice + ':' + ratePct;
    if (opts.cacheKey) {
      const hit = await cacheLookup(opts.cacheKey);
      if (hit && hit.file) {
        cacheHits++;
        return { blobId, fileName: hit.file, url: cloudUrl(hit.file), chars: take, cached: true, model };
      }
    }
    const bridge = typeof window !== 'undefined' ? window.AndroidTTS : null;
    if (!bridge || typeof bridge.edgeTts !== 'function') throw new Error('cloud_unavailable');
    const callStart = Date.now();
    let meta;
    try {
      const raw = await bridgeEdge(edgeVoice, text, ratePct, blobId, opts.timeoutMs || BRIDGE_TIMEOUT_MS);
      meta = JSON.parse(raw);
    } catch (e) {
      e.provider = 'microsoft';
      const msg = (e.message === 'edge_timeout') ? ('edge_timeout بعد ' + Math.round((Date.now() - callStart) / 1000) + ' ثانية') : String(e.message || '').slice(0, 300);
      await rememberDiag({ model, status: e.status || 0, message: msg, at: Date.now(), ms: Date.now() - callStart, stage: (e.diag && e.diag.stage) || '', chars: take });
      throw e;
    }
    await rememberDiag({ model, status: 200, message: '', at: Date.now(), ms: Date.now() - callStart, chars: take });
    if (opts.cacheKey) {
      await cacheStore(opts.cacheKey, { file: meta.file, bytes: meta.bytes || 0, at: Date.now(), model });
    }
    return { blobId, fileName: meta.file, url: cloudUrl(meta.file), chars: take, m4aBytes: meta.bytes, model };
  }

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
      // نجرّب كل موديلات القائمة بالترتيب: الحصة اليومية لكل موديل على حدة،
      // فلو واحد خلصت حصته قد يكون الآخر ما زال متاحًا
      let lastErr = null;
      const tried = [];
      for (let i = 0; i < order.length; i++) {
        const model = order[i];
        tried.push(model);
        const callStart = Date.now();
        try {
          const raw = await bridgeTts(geminiUrl(model), geminiHeaders(opts.key), geminiBody(spoken, voice), blobId, opts.timeoutMs || BRIDGE_TIMEOUT_MS);
          const meta = JSON.parse(raw);
          ttsModel = model;
          await rememberDiag({ model, status: 200, message: '', tashkeel: shapedOk, at: Date.now(), ms: Date.now() - callStart });
          try { await db.put('meta', { k: 'cloudModel', model }); } catch (e) {}
          if (opts.cacheKey) {
            await cacheStore(opts.cacheKey, { file: meta.file, bytes: meta.m4aBytes || 0, at: Date.now(), model });
          }
          await addUsage(take);
          await bumpQuota(model);
          return { blobId, fileName: meta.file, url: cloudUrl(meta.file), chars: take, m4aBytes: meta.m4aBytes, pcmBytes: meta.pcmBytes, model };
        } catch (e) {
          lastErr = e;
          const took = (e.diag && e.diag.totalMs != null) ? e.diag.totalMs : (Date.now() - callStart);
          const msg = (e.message === 'cloud_timeout')
            ? ('cloud_timeout بعد ' + Math.round(took / 1000) + ' ثانية')
            : (e.message || '').slice(0, 300);
          await rememberDiag({
            model, status: e.status || 0, message: msg, tashkeel: shapedOk, at: Date.now(), ms: took,
            stage: (e.diag && e.diag.stage) || '',
            host: (e.diag && e.diag.host) || '',
            bodyBytes: (e.diag && e.diag.bodyBytes) || 0,
            trace: (e.diag && e.diag.ms) || null,
            quota: e.quotaScope || '',
            chars: take,
          });
          const bodyText = String(e.message || '');
          if (e.status === 429) {
            e.quotaScope = /PerDay/i.test(bodyText) ? 'day' : (/PerMinute/i.test(bodyText) ? 'minute' : 'unknown');
            if (e.quotaScope === 'day') await markQuotaExhausted(model);
          }
          if (e.status === 400) e.rejectedLong = true;
          const retriable = e.status === 400 || e.status === 404 || e.status === 429 || e.status === 500 || e.status === 502 || e.status === 503 || e.status === 504;
          if (!retriable) { e.tried = tried.slice(); throw e; }
        }
      }
      if (lastErr) lastErr.tried = tried.slice();
      throw lastErr || new Error('cloud_failed');
    } catch (e) {
      // 429 = تجاوز معدل الطلبات (أو حصة) — لا نستنتج انتهاء الشهر من كود الرد
      if (e.code === 'rate_limited') {
        const err = new Error('rate_limited');
        err.code = 'rate_limited';
        err.retryAfter = e.retryAfter;
        err.quotaScope = e.quotaScope || 'unknown';
        err.tried = e.tried || [];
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
