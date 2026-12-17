// تَفْقِيط الأرقام: تحويل كل رقم في النص إلى كلمات عربية فصحى مشكَّلة قبل النطق.
// الهدف: ألا يصل إلى محرّك الصوت أي رقم إطلاقًا.

const ONES = ['صِفْر', 'وَاحِد', 'اثْنَانِ', 'ثَلَاثَة', 'أَرْبَعَة', 'خَمْسَة', 'سِتَّة', 'سَبْعَة', 'ثَمَانِيَة', 'تِسْعَة'];
const TEENS = ['عَشَرَة', 'أَحَدَ عَشَرَ', 'اثْنَا عَشَرَ', 'ثَلَاثَةَ عَشَرَ', 'أَرْبَعَةَ عَشَرَ', 'خَمْسَةَ عَشَرَ', 'سِتَّةَ عَشَرَ', 'سَبْعَةَ عَشَرَ', 'ثَمَانِيَةَ عَشَرَ', 'تِسْعَةَ عَشَرَ'];
const TENS = ['', 'عَشَرَة', 'عِشْرُونَ', 'ثَلَاثُونَ', 'أَرْبَعُونَ', 'خَمْسُونَ', 'سِتُّونَ', 'سَبْعُونَ', 'ثَمَانُونَ', 'تِسْعُونَ'];
const HUNDREDS = ['', 'مِئَة', 'مِئَتَانِ', 'ثَلَاثُمِئَة', 'أَرْبَعُمِئَة', 'خَمْسُمِئَة', 'سِتُمِئَة', 'سَبْعُمِئَة', 'ثَمَانُمِئَة', 'تِسْعُمِئَة'];

const SCALES = [
  { single: 'أَلْف', dual: 'أَلْفَانِ', few: 'آلَافٍ', many: 'أَلْفَاً', manyPlain: 'أَلْف' },
  { single: 'مِلْيُون', dual: 'مِلْيُونَانِ', few: 'مَلَايِينَ', many: 'مِلْيُونَاً', manyPlain: 'مِلْيُون' },
  { single: 'مِلْيَار', dual: 'مِلْيَارَانِ', few: 'مِلْيَارَاتٍ', many: 'مِلْيَارَاً', manyPlain: 'مِلْيَار' },
];

const MONTHS = ['يَنَايِر', 'فِبْرَايِر', 'مَارِس', 'أَبْرِيل', 'مَايُو', 'يُونْيُو', 'يُولْيُو', 'أَغُسْطُس', 'سِبْتِمْبِر', 'أُكْتُوبِر', 'نُوفِمْبِر', 'دِيسَمْبِر'];

const ORDINAL_ONES = ['', 'الْأَوَّل', 'الثَّانِي', 'الثَّالِث', 'الرَّابِع', 'الْخَامِس', 'السَّادِس', 'السَّابِع', 'الثَّامِن', 'التَّاسِع'];
const ORDINAL_TEENS = ['الْعَاشِر', 'الْحَادِي عَشَرَ', 'الثَّانِي عَشَرَ', 'الثَّالِثَ عَشَرَ', 'الرَّابِعَ عَشَرَ', 'الْخَامِسَ عَشَرَ', 'السَّادِسَ عَشَرَ', 'السَّابِعَ عَشَرَ', 'الثَّامِنَ عَشَرَ', 'التَّاسِعَ عَشَرَ'];
const ORDINAL_TENS = ['', '', 'الْعِشْرُونَ', 'الثَّلَاثُونَ', 'الْأَرْبَعُونَ', 'الْخَمْسُونَ', 'السِّتُّونَ', 'السَّبْعُونَ', 'الثَّمَانُونَ', 'التِّسْعُونَ'];

const CURRENCIES = [
  { re: /^(ج\.?\s?م|جنيه|جنيها|جنيهاً|جنيهات)$/, word: 'جُنَيْهَاً', plural: 'جُنَيْهَات', sub: 'قِرْشَاً' },
  { re: /^(ر\.?\s?س|ريال|ريالا|ريالاً)$/, word: 'رِيَالَاً', plural: 'رِيَالَات', sub: 'هَلَلَةً' },
  { re: /^(دولار|دولارا|دولاراً|\$|usd)$/i, word: 'دُلَارَاً', plural: 'دُلَارَات', sub: 'سِنْتاً' },
  { re: /^(يورو|€|eur)$/i, word: 'يُورُو', plural: 'يُورُو', sub: 'سِنْتاً' },
  { re: /^(دينار|دينارا|ديناراً)$/, word: 'دِينَارَاً', plural: 'دَنَانِير', sub: 'فِلْساً' },
];

// ── أدوات صرفية ───────────────────────────────────────────────
function caseEnd(word, caseName, idafa) {
  if (caseName === 'genitive' || caseName === 'accusative') {
    return word
      .replace(/ُونَ$/, 'ِينَ')
      .replace(/َانِ$/, 'َيْنِ')
      .replace(/ٌ$/, 'ٍ');
  }
  return idafa ? word.replace(/ٌ$/, 'ُ') : word;
}

function withEnding(stem, caseName, idafa) {
  // المثنى وجمع المذكر السالم لا يقبلان تنوينًا
  if (/(َانِ|ُونَ|ِينَ)$/.test(stem)) return caseEnd(stem, caseName, idafa);
  if (idafa) {
    if (/(َانِ)$/.test(stem)) return stem.replace(/َانِ$/, 'َيِ');
    return stem + (caseName === 'genitive' ? 'ِ' : caseName === 'accusative' ? 'َ' : 'ُ');
  }
  const end = caseName === 'genitive' ? 'ٍ' : caseName === 'accusative' ? 'ً' : 'ٌ';
  return stem + end;
}

// 1..999
function under1000(n, caseName, idafa) {
  if (!Number.isFinite(n) || n < 0) return ['صِفْر'];
  if (n > 999) return digitsToWords(Math.floor(n));
  const out = [];
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (h) {
    if (h === 2) out.push(caseEnd(HUNDREDS[2], caseName, false));
    else if (h === 1) out.push(withEnding('مِئَة', caseName, r > 0 ? false : idafa));
    else out.push(withEnding(HUNDREDS[h], caseName, r > 0 ? false : idafa));
  }
  if (r) {
    if (r < 10) {
      out.push(withEnding(ONES[r], caseName, idafa && out.length === 0 && h === 0));
    } else if (r === 10) {
      out.push(withEnding('عَشَرَة', caseName, idafa && out.length === 0 && h === 0));
    } else if (r < 20) {
      out.push(TEENS[r - 10]);
    } else {
      const u = r % 10;
      const t = Math.floor(r / 10);
      if (u) {
        out.push(withEnding(ONES[u], caseName, false) + ' وَ' + caseEnd(TENS[t], caseName, false));
      } else {
        out.push(caseEnd(TENS[t], caseName, false));
      }
    }
  }
  return out;
}

// عدد صحيح غير سالب إلى كلمات مشكَّلة
export function intToWords(n, opts = {}) {
  const caseName = opts.caseName || 'nominative';
  const idafa = !!opts.idafa;
  n = Math.floor(Math.abs(Number(n) || 0));
  if (n === 0) return 'صِفْر';

  const groups = [];
  let rest = n;
  for (let s = 0; s < 3 && rest > 0; s++) {
    groups.push({ value: rest % 1000, scale: s });
    rest = Math.floor(rest / 1000);
  }
  if (rest > 0) groups.push({ value: rest, scale: 3 });

  const parts = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (!g.value) continue;
    if (g.scale === 0) {
      const last = parts.length === 0;
      parts.push(...under1000(g.value, caseName, idafa && last && i === 0));
      continue;
    }
    const sc = SCALES[g.scale - 1];
    if (!sc) { parts.push(...under1000(g.value, caseName, false)); continue; }
    if (g.value === 1) parts.push(withEnding(sc.single, caseName, false));
    else if (g.value === 2) parts.push(withEnding(sc.dual, caseName, false));
    else if (g.value <= 10) {
      const head = under1000(g.value, caseName, true).join(' وَ');
      parts.push(head + ' ' + sc.few);
    } else if (g.value < 100) {
      const head = under1000(g.value, caseName, false).join(' وَ');
      parts.push(head + ' ' + sc.many);
    } else {
      // مئة ألفٍ، مئتا ألفٍ، ثلاثمئة ألفٍ
      const head = under1000(g.value, caseName, true).join(' وَ');
      parts.push(head + ' ' + withEnding(sc.single, 'genitive', false));
    }
  }
  return parts.join(' وَ');
}

const DIGIT_WORDS = ['صِفْر', 'وَاحِد', 'اثْنَان', 'ثَلَاثَة', 'أَرْبَعَة', 'خَمْسَة', 'سِتَّة', 'سَبْعَة', 'ثَمَانِيَة', 'تِسْعَة'];

// قراءة رقم طويل خانةً خانة (أكواد، ISBN، أرقام هواتف)
export function digitsToWords(numStr) {
  return String(numStr).replace(/[^0-9٠-٩]/g, '')
    .split('')
    .map(d => DIGIT_WORDS[+latinize(d)])
    .join(' ');
}

function ordinal(day) {
  day = Number(day);
  if (day < 1 || day > 31) return String(day);
  if (day <= 10) return ORDINAL_ONES[day] || ORDINAL_TEENS[day - 10];
  if (day < 20) return ORDINAL_TEENS[day - 10];
  const u = day % 10;
  const t = Math.floor(day / 10);
  if (u === 0) return ORDINAL_TENS[t];
  if (u === 1) return 'الْحَادِي وَ' + ORDINAL_TENS[t];
  if (u === 2) return 'الثَّانِي وَ' + ORDINAL_TENS[t];
  return ORDINAL_ONES[u] + ' وَ' + ORDINAL_TENS[t];
}

// ── التحويل من الأرقام الهندية واللاتينية ──────────────────────
export function latinize(s) {
  return String(s)
    .replace(/[\u0660-\u0669]/g, d => String.fromCharCode(d.charCodeAt(0) - 0x0660 + 48))
    .replace(/[\u06F0-\u06F9]/g, d => String.fromCharCode(d.charCodeAt(0) - 0x06F0 + 48))
    .replace(/\u066B/g, '.')
    .replace(/\u066C/g, ',');
}

function cleanNumber(raw) {
  // فواصل الآلاف: 1,250 أو 1٬250 → 1250
  return raw.replace(/[٬,\s]/g, '').replace(/\u066C/g, '');
}

function currencyWord(tok) {
  const t = tok.trim().toLowerCase().replace(/\s+/g, '');
  for (const c of CURRENCIES) if (c.re.test(t)) return c;
  return null;
}

const CURRENCY_RE = '(ج\\.?\\s?م|جنيه|جنيهاً?|ريال|ر\\.?\\s?س|دولار|دولاراً|يورو|دينار|\\$|€|EGP|USD|EUR)';
const YEAR_TRIGGER = '(عام|عَام|سنة|سَنَة|سنه|عامي|عَامَيْ)';

/**
 * tafqeet(text) → يحوّل كل رقم في النص إلى كلمات عربية فصحى مشكَّلة.
 */
const PROTECT_RE = /\S+/g;
const AR_CHAR = /[\u0600-\u06FF]/;

// التوكنات التي لا يجوز تفقيط أرقامها: كود لاتيني، رابط، بريد، مسار URL، أو رقم دولي
function shouldProtect(tok) {
  if (AR_CHAR.test(tok)) return false;
  if (/^\d{1,4}\/\d{1,2}\/\d{1,4}$/.test(tok)) return false;   // تاريخ، ليس مسارًا
  if (/[A-Za-z]/.test(tok)) return true;                 // أكواد لاتينية مثل E/ESCWA/CL3.SEP
  if (/[\/]/.test(tok) && (tok.match(/\//g) || []).length >= 2 && /\d/.test(tok)) return true; // مسار URL
  if (/@/.test(tok) && /\d/.test(tok)) return true;      // بريد
  return false;
}

export function tafqeet(input) {
  if (!input) return '';
  // حماية التوكنات اللاتينية والأكواد والروابط والبريد: لا تُفقَّط ولا تُلمس
  const saved = [];
  let s = String(input).replace(PROTECT_RE, (m) => {
    if (!shouldProtect(m)) return m;
    saved.push(m);
    return '\uE000' + String.fromCharCode(0xE100 + saved.length - 1) + '\uE001';
  });
  s = latinize(s);

  // إضافة مسافة تلقائية إذا كان الرقم ملتصقًا بحرف عربي في النص الأصلي (شائع في استخراج PDF)
  const AR_LETTER = /[\u0621-\u064A]/;
  const pad = (out, whole, offset, len) => {
    const before = offset > 0 ? whole[offset - 1] : ' ';
    const after = offset + len < whole.length ? whole[offset + len] : ' ';
    const needBefore = AR_LETTER.test(before) && !/\s/.test(before);
    const needAfter = AR_LETTER.test(after) && !/\s/.test(after);
    return (needBefore ? ' ' : '') + out + (needAfter ? ' ' : '');
  };

  // ١) تواريخ كاملة: 17/12/2026 أو 17-12-2026
  s = s.replace(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/g, (m, d, mo, y, off, whole) => {
    const day = Number(d), month = Number(mo), year = Number(y);
    if (day < 1 || day > 31 || month < 1 || month > 12) return m;
    return pad(ordinal(day) + ' مِنْ ' + MONTHS[month - 1] + ' عَام ' + intToWords(year, { caseName: 'genitive' }), whole, off, m.length);
  });

  // ١ب) تاريخ بصيغة سنة/شهر/يوم: 2026/12/17
  s = s.replace(/\b(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})\b/g, (m, y, mo, d, off, whole) => {
    const day = Number(d), month = Number(mo), year = Number(y);
    if (day < 1 || day > 31 || month < 1 || month > 12) return m;
    return pad(ordinal(day) + ' مِنْ ' + MONTHS[month - 1] + ' عَام ' + intToWords(year, { caseName: 'genitive' }), whole, off, m.length);
  });

  // ٢) النسب المئوية بالعلامة قبل الرقم أو بعده: ٪٢٧ / 27% / 27 بالمئة
  const percentWords = (num) => {
    const raw = cleanNumber(num);
    if (!/[.,]/.test(raw)) return intToWords(Number(raw), { caseName: 'nominative' });
    const [ip, fp] = raw.split(/[.,]/);
    return intToWords(Number(ip), { caseName: 'nominative' }) + ' فَاصِلَة ' + intToWords(Number(fp), { caseName: 'nominative' });
  };
  s = s.replace(/(٪|%)\s*(\d+(?:[.,]\d+)?)/g, (m, mark, num, off, whole) => {
    if (!isFinite(Number(cleanNumber(num)))) return m;
    return pad(percentWords(num) + ' بِالْمِئَةِ', whole, off, m.length);
  });
  s = s.replace(/(\d+(?:[.,]\d+)?)\s*(٪|%|بالمئة|بالمائة|في\s+المائة|في\s+المئة|في المية)/g, (m, num, mark, off, whole) => {
    if (!isFinite(Number(cleanNumber(num)))) return m;
    return pad(percentWords(num) + ' بِالْمِئَةِ', whole, off, m.length);
  });

  // ٣) المبالغ: ١٢٥٠ ج.م
  s = s.replace(new RegExp('(\\d[\\d,\\.]*)\\s*' + CURRENCY_RE, 'gi'), (m, num, cur, off, whole) => {
    const c = currencyWord(cur);
    if (!c) return m;
    const val = Number(cleanNumber(num));
    if (!isFinite(val)) return m;
    const wholeNum = Math.floor(val);
    const frac = Math.round((val - wholeNum) * 100);
    let out = intToWords(wholeNum, { caseName: 'nominative' }) + ' ' + c.word;
    if (frac > 0) out += ' و' + intToWords(frac, { caseName: 'nominative' }) + ' ' + c.sub;
    return pad(out, whole, off, m.length);
  });

  // ٤ب) مدى سنوات بعد «عامي/عام»: بين عامي ٢٠١٩ و٢٠٢٥ — الاثنان مجروران
  s = s.replace(new RegExp(YEAR_TRIGGER + '\\s+(\\d{4})\\s*و\\s*(\\d{4})\\b', 'g'), (m, trig, a, b, off, whole) => {
    return pad(trig + ' ' + intToWords(Number(a), { caseName: 'genitive' }) + ' وَ' + intToWords(Number(b), { caseName: 'genitive' }), whole, off, m.length);
  });

  // ٤) السنوات بعد «عام/سنة»: مجرورة
  s = s.replace(new RegExp(YEAR_TRIGGER + '\\s+(\\d{4})\\b', 'g'), (m, trig, y, off, whole) => {
    return pad(trig + ' ' + intToWords(Number(y), { caseName: 'genitive' }), whole, off, m.length);
  });

  // ٥) المدى: ٢٠١٩-٢٠٢٥ (سنوات) أو ٣-٥ (نطاق صغير). غير ذلك يُقرأ خانةً خانة (أكواد، رموز بريد)
  s = s.replace(/\b(\d{1,12})\s*[-–—]\s*(\d{1,12})\b/g, (m, a, b, off, whole) => {
    const ya = Number(a), yb = Number(b);
    const bothYears = a.length === 4 && b.length === 4 && ya >= 1300 && ya <= 2100 && yb >= 1300 && yb <= 2100;
    const smallRange = a.length <= 3 && b.length <= 3;
    if (bothYears || smallRange) {
      return pad(intToWords(ya, { caseName: 'genitive' }) + ' إِلَى ' + intToWords(yb, { caseName: 'genitive' }), whole, off, m.length);
    }
    return pad(digitsToWords(a) + ' شَرْطَة ' + digitsToWords(b), whole, off, m.length);
  });

  // ٦) رقم متبوع بكلمة مقياس: ٣٢ مليون، ٣ ألف
  s = s.replace(/(\d+(?:[.,]\d+)?)\s*(مليون|مِلْيُون|مليار|مِلْيَار|ألف|آلاف|ألاف)/g, (m, num, word, off, whole) => {
    const val = Number(cleanNumber(num));
    if (!isFinite(val)) return m;
    const key = /مليار|مِلْيَار/.test(word) ? 2 : /مليون|مِلْيُون/.test(word) ? 1 : 0;
    const sc = SCALES[key];
    let out;
    if (!Number.isInteger(val)) {
      const ip = Math.floor(val);
      const fp = (String(num).split(/[.,]/)[1] || '0');
      out = intToWords(ip, { caseName: 'nominative' }) + ' فَاصِلَة ' + intToWords(Number(fp), { caseName: 'nominative' }) + ' ' + sc.many;
      return pad(out, whole, off, m.length);
    }
    if (val === 1) out = withEnding(sc.single, 'nominative', false);
    else if (val === 2) out = withEnding(sc.dual, 'nominative', false);
    else if (val >= 3 && val <= 10) out = under1000(val, 'nominative', true).join(' وَ') + ' ' + sc.few;
    else if (val >= 11 && val < 100) out = intToWords(val, { caseName: 'nominative' }) + ' ' + sc.many;
    else out = intToWords(val, { caseName: 'nominative' }) + ' ' + withEnding(sc.single, 'genitive', false);
    return pad(out, whole, off, m.length);
  });

  // ٧) الأعداد العشرية: 12.75
  s = s.replace(/\b(\d+)[.,](\d+)\b/g, (m, a, b, off, whole) => {
    const pause = (w) => w.replace(/ٌ/g, '');
    return pad(pause(intToWords(Number(a), { caseName: 'nominative' })) + ' فَاصِلَة ' + pause(intToWords(Number(b), { caseName: 'nominative' })), whole, off, m.length);
  });

  // ٨) السالب: -5
  s = s.replace(/(^|[\s(])-\s*(\d+)\b/g, (m, pre, n) => pre + 'سَالِب ' + intToWords(Number(n), { caseName: 'nominative' }).replace(/ٌ$/, ''));

  // ٩) أي رقم متبقٍّ: صيغة اسمية قياسية، والأرقام الطويلة خانةً خانة
  s = s.replace(/\d+/g, (m, off, whole) => {
    const isPhone = /^0\d{7,}$/.test(m);
    const out = (m.length > 12 || isPhone) ? digitsToWords(m) : intToWords(Number(m), { caseName: 'nominative' });
    return pad(out, whole, off, m.length);
  });

  // ١٠) علامات نسبة بقيت لوحدها
  s = s.replace(/\s*(٪|%)\s*/g, ' بِالْمِئَةِ ');

  // ١١) استرجاع التوكنات المحمية
  s = s.replace(/\uE000([\uE100-\uF8FF])\uE001/g, (m, ch) => saved[ch.charCodeAt(0) - 0xE100] || m);

  return s.replace(/[ \t]+/g, ' ').replace(/ +([،.:؛!؟])/g, '$1');
}
