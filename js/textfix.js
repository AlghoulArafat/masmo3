// إصلاح النص العربي المستخرج من PDF + تجزئة الجمل + تطبيع البحث
const AR_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const AR_LETTER = /[\u0621-\u064A]/;

// خريطة أشكال العرض (Presentation Forms-B) إلى الحروف الأساسية
const FORMS = (() => {
  const map = {};
  const groups = [
    [0x0621, 0xFE80, 1], [0x0622, 0xFE81, 2], [0x0623, 0xFE83, 2], [0x0624, 0xFE85, 2],
    [0x0625, 0xFE87, 2], [0x0626, 0xFE89, 4], [0x0627, 0xFE8D, 2], [0x0628, 0xFE8F, 4],
    [0x0629, 0xFE93, 2], [0x062A, 0xFE95, 4], [0x062B, 0xFE99, 4], [0x062C, 0xFE9D, 4],
    [0x062D, 0xFEA1, 4], [0x062E, 0xFEA5, 4], [0x062F, 0xFEA9, 2], [0x0630, 0xFEAB, 2],
    [0x0631, 0xFEAD, 2], [0x0632, 0xFEAF, 2], [0x0633, 0xFEB1, 4], [0x0634, 0xFEB5, 4],
    [0x0635, 0xFEB9, 4], [0x0636, 0xFEBD, 4], [0x0637, 0xFEC1, 4], [0x0638, 0xFEC5, 4],
    [0x0639, 0xFEC9, 4], [0x063A, 0xFECD, 4], [0x0641, 0xFED1, 4], [0x0642, 0xFED5, 4],
    [0x0643, 0xFED9, 4], [0x0644, 0xFEDD, 4], [0x0645, 0xFEE1, 4], [0x0646, 0xFEE5, 4],
    [0x0647, 0xFEE9, 4], [0x0648, 0xFEED, 2], [0x0649, 0xFEEF, 2], [0x064A, 0xFEF1, 4],
  ];
  for (const [base, start, n] of groups)
    for (let i = 0; i < n; i++) map[start + i] = String.fromCharCode(base);
  // لام-ألف
  map[0xFEF5] = 'لآ'; map[0xFEF6] = 'لآ'; map[0xFEF7] = 'لأ'; map[0xFEF8] = 'لأ';
  map[0xFEF9] = 'لإ'; map[0xFEFA] = 'لإ'; map[0xFEFB] = 'لا'; map[0xFEFC] = 'لا';
  // ليغاتيرات شائعة في PDF العربي
  map[0xFDF2] = 'الله'; map[0xFDFA] = 'صلى الله عليه وسلم';
  return map;
})();

export function hasForms(s) {
  for (const ch of s) { const c = ch.codePointAt(0); if (c >= 0xFE70 && c <= 0xFEFF) return true; }
  return false;
}

// أشكال لام-ألف (ﻵ ﻶ ﻷ ﻸ ﻹ ﻺ ﻻ ﻼ) تُعامل كوحدة واحدة عند العكس:
// تُستبدل برمز بديل واحد قبل العكس، ثم تُفكّ إلى حرفين بالترتيب الصحيح بعده.
const LAM_ALEF_PLACE = {
  0xFEF5: '\uE000', 0xFEF6: '\uE000', 0xFEF7: '\uE001', 0xFEF8: '\uE001',
  0xFEF9: '\uE002', 0xFEFA: '\uE002', 0xFEFB: '\uE003', 0xFEFC: '\uE003',
};
const LAM_ALEF_BACK = { '\uE000': 'لآ', '\uE001': 'لأ', '\uE002': 'لإ', '\uE003': 'لا' };

function mapForms(s) {
  let out = '';
  for (const ch of s) out += FORMS[ch.codePointAt(0)] || ch;
  return out;
}

const KEEP_RUN = /[0-9\u0660-\u0669\u06F0-\u06F9A-Za-z@#%&+\-\/._]/;

// يحوّل نصًّا بصريًا (حروف مقلوبة) إلى ترتيب منطقي مقروء
export function visualToLogical(s) {
  // قبل أي تحويل: كل شكل لام-ألف يصبح رمزًا واحدًا حتى لا ينقلب نصفه عند العكس
  const ph = [...String(s || '')].map(c => LAM_ALEF_PLACE[c.codePointAt(0)] || c).join('');
  const base = mapForms(ph);
  const chars = [...base].reverse();
  // إعادة عكس مقاطع الأرقام واللاتينية حتى تبقى مقروءة
  let out = '';
  let i = 0;
  while (i < chars.length) {
    if (KEEP_RUN.test(chars[i])) {
      let j = i;
      while (j < chars.length && KEEP_RUN.test(chars[j])) j++;
      out += chars.slice(i, j).reverse().join('');
      i = j;
    } else { out += chars[i]; i++; }
  }
  // بعد العكس: يفكّ الرمز البديل إلى لام ثم ألف (أو همزتها) بالترتيب الصحيح
  return out.replace(/[\uE000-\uE003]/g, c => LAM_ALEF_BACK[c] || c);
}

/**
 * قرينة الاتجاه: النص المقلوب بصريًا فيه علامات إحصائية واضحة —
 * كلمات تبدأ بتاء مربوطة (لا تبدأ بها كلمة عربية)، وكلمات تنتهي بـ«ال»،
 * و«ال» واقفة لوحدها. الأصل عدم العكس: لا نعكس إلا بتوافق هذه العلامات.
 */
export function reversedScore(text) {
  // أشكال العرض تُحوَّل لحروفها قبل القياس، وإلا ما انعرفتش الكلمات المقلوبة
  const toks = mapForms(String(text || '')).split(/[\s\u00A0]+/).filter(Boolean);
  let score = 0, words = 0;
  for (const t of toks) {
    const w = t.replace(/[،.:؛!؟()«»"'\[\]\-–—…]/g, '');
    if (!w) continue;
    words++;
    if (/^ة/.test(w)) score += 2;
    if (w.length > 2 && /ال$/.test(w)) score += 1;
    if (/^[اأإآ]ل$/.test(w)) score += 1;
  }
  return { score, words, ratio: words ? score / words : 0 };
}

/** لا نعكس إلا إذا كانت القرينة قوية. الأصل: النص سليم. */
export function looksReversed(text) {
  const r = reversedScore(text);
  return r.words >= 6 && r.score >= 4 && r.ratio >= 0.2;
}

// ينظّف نصًّا مستخرجًا من PDF ويعيد {text, fixed}
export function repairArabic(raw, reverse) {
  let s = String(raw || '').replace(/\u0000/g, '');
  let fixed = false;
  // القرار يأتي من الخارج (قرينة الصفحة). بلا قرار صريح: لا نعكس.
  if (reverse === true) { s = mirrorBrackets(visualToLogical(s)); fixed = true; }
  // بلا عكس: نُحوّل أشكال العرض إلى حروفها فقط، والترتيب كما هو
  else if (hasForms(s)) { s = mapForms(s); fixed = true; }
  s = s.replace(/\u0640+/g, ''); // تطويل
  s = s.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, ''); // محارف اتجاه
  s = s.replace(/[ \t]+/g, ' ').trim();
  return { text: s, fixed };
}

export function hasArabic(s) { return AR_RE.test(s || ''); }

// نسبة الحروف العربية من مجموع الحروف فقط (الأرقام والرموز لا تُحتسب)
export function arabicRatio(s) {
  const letters = [...(s || '')].filter(c => /[A-Za-z\u0621-\u064A]/.test(c));
  if (!letters.length) return 0;
  return letters.filter(c => AR_LETTER.test(c)).length / letters.length;
}

// قلب الأقواس عند عكس نص بصري
const MIRROR = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«' };
export function mirrorBrackets(s) {
  return [...(s || '')].map(c => MIRROR[c] || c).join('');
}

// تطبيع للبحث: إزالة التشكيل وتوحيد الألف والتاء المربوطة
export function normSearch(s) {
  return (s || '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[\u0660-\u0669]/g, d => String.fromCharCode(d.charCodeAt(0) - 0x0660 + 48))
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

// أرقام عربية-هندية إلى لاتينية للنطق + فك الفواصل
export function speakableNumbers(s) {
  return (s || '')
    .replace(/[\u0660-\u0669]/g, d => String.fromCharCode(d.charCodeAt(0) - 0x0660 + 48))
    .replace(/\u066B/g, '.').replace(/\u066C/g, ',');
}

const ENDERS = ['؟', '!', '?', '.', '…', '؛', ':', '۔'];
const SOFT = ['،', ','];

// تجزئة نص إلى جمل منطقية (تحتفظ بعلامة النهاية)
export function splitSentences(text) {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  if (!t) return [];
  const out = [];
  let buf = '';
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    buf += ch;
    if (ENDERS.includes(ch)) {
      // لا نقطع بعد نقطة عشرية أو داخل اختصار مثل «ص.ب»
      const next = t[i + 1] || '';
      const prev = t[i - 1] || '';
      if (ch === '.' && /[0-9٠-٩]/.test(prev) && /[0-9٠-٩]/.test(next)) continue;
      if (ch === '.' && next && /[^\s]/.test(next)) continue;
      if (ch === ':' && next && /[0-9٠-٩]/.test(next)) continue;
      out.push(buf.trim()); buf = '';
    }
  }
  if (buf.trim()) out.push(buf.trim());
  // ضم الجمل القصيرة جدًا إلى ما قبلها
  const merged = [];
  for (const s of out) {
    if (merged.length && s.replace(/\s/g, '').length <= 2) merged[merged.length - 1] += ' ' + s;
    else merged.push(s);
  }
  return merged.filter(s => s.replace(/[\s.،؛:]/g, '').length > 0);
}

// تقسيم نص طويل إلى مقاطع نطق آمنة (بعض المحركات تقطع فوق ٢٠٠ حرف)
export function chunkForSpeech(text, max = 170) {
  const t = (text || '').trim();
  if (t.length <= max) return [t];
  const parts = [];
  let rest = t;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(' ', max);
    if (cut < max * 0.5) cut = rest.search(/[،,.\s]/) > 0 ? rest.search(/[،,.\s]/) : max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts.filter(Boolean);
}

export function estimateSeconds(text, rate = 1) {
  const n = (text || '').replace(/\s+/g, ' ').length;
  return Math.max(1, Math.round(n / (13.5 * Math.max(0.5, rate))));
}

export function fmtDuration(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return `${arNum(sec)} ث`;
  const m = Math.round(sec / 60);
  if (m < 60) return `${arNum(m)} د`;
  const h = Math.floor(m / 60), mm = m % 60;
  return mm ? `${arNum(h)} س ${arNum(mm)} د` : `${arNum(h)} س`;
}

// رقم عشري بأرقام هندية وفاصلة عربية، مع حذف «٫٠» الزائدة
export function arDecimal(x, digits = 1) {
  const v = Number(x) || 0;
  // الفاصلة العشرية نقطة لاتينية: فاصلة «٫» العربية تنقلب خاناتها في سياق RTL
  let s = v.toFixed(digits).replace('.0', '');
  return arNum(s);
}

// حجم بالميجا: صفر يظهر «٠» بلا كسر
export function fmtSize(bytes) {
  const mb = (Number(bytes) || 0) / 1048576;
  if (mb < 0.05) return '٠ ميجا';
  return arDecimal(mb, 1) + ' ميجا';
}

export function arNum(n) {
  return String(n).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[+d]);
}

export function fmtRelative(ts) {
  const diff = (Date.now() - ts) / 1000;
  if (diff < 60) return 'الآن';
  if (diff < 3600) return `${arNum(Math.floor(diff / 60))} د`;
  if (diff < 86400) return `${arNum(Math.floor(diff / 3600))} س`;
  const d = Math.floor(diff / 86400);
  if (d === 1) return 'أمس';
  if (d < 30) return `${arNum(d)} ي`;
  return `${arNum(Math.floor(d / 30))} ش`;
}

// جمع عربي مبسّط: واحد، مثنى، جمع قلة (٣–١٠)، تمييز مفرد (١١+)
export function pluralAr(n, forms) {
  const c = Math.abs(Number(n) || 0);
  if (c === 1) return forms.one;
  if (c === 2) return forms.two;
  if (c >= 3 && c <= 10) return arNum(c) + ' ' + forms.few;
  return arNum(c) + ' ' + forms.many;
}

export const DOC_FORMS = { one: 'مستند واحد', two: 'مستندان', few: 'مستندات', many: 'مستندًا' };
export const PICK_FORMS = { one: 'مستند واحد محدد', two: 'مستندان محددان', few: 'مستندات محددة', many: 'مستندًا محددًا' };
export const PAGE_FORMS = { one: 'صفحة واحدة', two: 'صفحتان', few: 'صفحات', many: 'صفحة' };
export const ELEM_FORMS = { one: 'عنصر واحد', two: 'عنصران', few: 'عناصر', many: 'عنصرًا' };
export const ELEM_DESC_FORMS = { one: 'عنصر وصفي واحد', two: 'عنصران وصفيان', few: 'عناصر وصفية', many: 'عنصرًا وصفيًا' };
export const SCAN_FORMS = { one: 'صفحة ممسوحة', two: 'صفحتان ممسوحتان', few: 'صفحات ممسوحة', many: 'صفحة ممسوحة' };
export const MIN_FORMS = { one: 'دقيقة واحدة', two: 'دقيقتين', few: 'دقائق', many: 'دقيقة' };
export const CHAR_FORMS = { one: 'حرف واحد', two: 'حرفان', few: 'أحرف', many: 'حرفًا' };
export const VOICE_FORMS = { one: 'صوت عربي واحد', two: 'صوتان عربيان', few: 'أصوات عربية', many: 'صوتًا عربيًا' };
export const ROW_FORMS = { one: 'صف واحد', two: 'صفان', few: 'صفوف', many: 'صفًا' };
export const COL_FORMS = { one: 'عمود واحد', two: 'عمودان', few: 'أعمدة', many: 'عمودًا' };
export const SEG_FORMS = { one: 'مقطع واحد', two: 'مقطعان', few: 'مقاطع', many: 'مقطعًا' };
