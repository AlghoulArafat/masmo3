// إصلاح نص PDF المستخرج: عيوب شائعة في ملفات عربية مصدّرة من برامج تصميم.
import { lexiconLoaded, fixWordLexicon } from './lexicon.js';
// القاعدة الحاكمة: لا نلمس كلمة سليمة. عند الشك نترك النص كما هو.

const AR = '\\u0621-\\u064A';
const AR_RE = new RegExp('[' + AR + ']');

// حروف لا تُكتب وحدها في العربية الفصحى عمليًا؛ وجودها منفردة يعني كلمة مقطوعة
const TAIL_LETTERS = new Set(['ب', 'ت', 'ث', 'ج', 'ح', 'خ', 'د', 'ذ', 'ر', 'ز', 'س', 'ش', 'ص', 'ض', 'ط', 'ظ', 'ع', 'غ', 'ف', 'ق', 'ك', 'ل', 'م', 'ن', 'ه', 'ي', 'ا', 'ة', 'ى']);
const HEAD_LETTERS = new Set(['و', 'ف']);

/**
 * إصلاح لام-ألف المكسورة: «االقتصادية» ← «الاقتصادية»، «اإلسكوا» ← «الإسكوا»
 * النمط: ألف زائدة قبل (ا/إ/أ/آ) + لام في أول الكلمة.
 */
const BOUND = '(^|[\\s(«"\'\\[\\-–—:؛،])';

export function fixLamAlef(s) {
  let out = String(s || '');
  // لام-ألف مقلوبة: «اال» ← «الا» · «األ» ← «الأ» · «اإل» ← «الإ» · «اآل» ← «الآ»
  // القاعدة: ا + (ا|إ|أ|آ) + ل  ←  ا + ل + نفس الحرف
  out = out.replace(/ا([اإأآ])ل/g, 'ال$1');
  return out;
}

/** لام-ألف مقلوبة في آخر الكلمة: عىل ← على، إىل ← إلى */
export function fixReversedLamAlef(s) {
  return String(s || '').replace(/ىل(?=$|[\s،.:؛!؟)»\]\-])/g, 'لى');
}

/** لام-همزة مقلوبة في أول الكلمة: «ألن» ← «لأن»، «إلرسال» ← «لإرسال».
 *  قاعدة محافظة: قائمة كلمات محددة فقط، حتى لا تتأذى كلمات سليمة مثل «ألمانيا» أو «ألوان». */
const LAM_MAP = new Map([
  ['ألن', 'لأن'], ['ألنه', 'لأنه'], ['ألنك', 'لأنك'], ['ألنها', 'لأنها'], ['ألنهم', 'لأنهم'],
  ['ألني', 'لأني'], ['ألنا', 'لأنا'], ['ألصحاب', 'لأصحاب'], ['ألنشطة', 'لأنشطة'], ['ألي', 'لأي'],
  ['ألية', 'لأية'], ['ألول', 'لأول'], ['ألخيرة', 'لأخيرة'],
  ['إلرسال', 'لإرسال'], ['إلصدار', 'لإصدار'], ['إلضافة', 'لإضافة'], ['إلدارة', 'لإدارة'],
  ['إلنشاء', 'لإنشاء'], ['إلعداد', 'لإعداد'], ['إلنتاج', 'لإنتاج'], ['إلنترنت', 'لإنترنت'],
]);
export function fixReversedLamHamza(s) {
  return String(s || '').replace(/(^|[\s(«"'\[\-–—:؛،])([\u0621-\u064A]+)/g, (m, pre, word) => {
    const fixed = LAM_MAP.get(word);
    return fixed ? pre + fixed : m;
  });
}

/**
 * «ال» واقفة لوحدها بين مسافتين ← «لا». أداة التعريف لا تُكتب واقفة أبدًا،
 * فالقرينة قوية. ولا نلمس «ال» داخل كلمة أو ملتصقة بحرف («عالم»، «سالم»، «الكلام»).
 */
export function fixStandaloneAlefLam(s) {
  // استثناء: «ال» قبل رقم شرعية («الـ١٨»)، فما نلمسهاش
  return String(s || '').replace(/(^|[\s(«"'\[\-–—:؛،])ال(?=$|[\s،.:؛!؟)»\]\-–—…])(?!\s*[0-9\u0660-\u0669])/g, '$1لا');
}

/**
 * «اهلل» و«هللا» تسلسلان لا وجود لهما في العربية: ناتجان عن تخزين شكل «ﷲ» بترتيب مقلوب.
 * «لله» وحدها لا تُلمس لأنها كلمة صحيحة (تكرارها في القاموس ١٠٦١٨٧٦).
 */
export function fixAllahSequence(s) {
  return String(s || '').replace(/اهلل/g, 'الله').replace(/هللا/g, 'الله');
}

/** تنوين منزاح قبل الهمزة: «بناًء» ← «بناءً» */
export function fixShiftedTanween(s) {
  return String(s || '')
    .replace(/([\u0621-\u064A])([\u064B-\u064D])([ء])/g, '$1$3$2')
    // لام-ألف مقلوبة بعد تنوين: «إيصاًال» ← «إيصالًا»
    .replace(/اًال/g, 'الاً');
}

/** تنوين متقطع: «تقنًي ا» ← «تقنيًا»، «جنيًه ا» ← «جنيهًا» */
export function fixSplitTanween(s) {
  return String(s || '')
    // «تقنًي ا» ← «تقنيًا»
    .replace(/([\u0621-\u064A])([\u064B-\u064D])([يه])\s+ا(?=$|[\s،.:؛!؟)»])/g, '$1$3$2ا')
    // «كتابً ا» ← «كتابًا»
    .replace(/([\u0621-\u064A])([\u064B-\u064D])\s+ا(?=$|[\s،.:؛!؟)»])/g, '$1ا$2');
}

/** حذف التطويل والحركات الشاردة (حركة وحدها بين مسافتين) */
export function dropStrayMarks(s) {
  return String(s || '')
    .replace(/\u0640+/g, '')
    .replace(/(^|\s)[\u064B-\u0652\u0670\u0653-\u0655]+(?=\s|$)/g, ' ')
    .replace(/\s{2,}/g, ' ');
}

/**
 * فصل الأرقام الملتصقة بالحروف العربية: «٣٢مليون» ← «٣٢ مليون»
 * لا يمس التوكنات اللاتينية مثل CL3 أو E/ESCWA/2025.
 */
export function splitArabicDigits(s) {
  return String(s || '')
    .replace(new RegExp('([' + AR + '])([0-9\\u0660-\\u0669])', 'g'), '$1 $2')
    .replace(new RegExp('([0-9\\u0660-\\u0669])([' + AR + '])', 'g'), '$1 $2');
}

/**
 * تلزيق الحروف المبتورة: حرف عربي واحد بين مسافتين يُلحق بالكلمة المجاورة.
 * محافظ: لا نلمس إلا الحرف المنفرد، وبشرط أن تكون الكلمة المجاورة كلمة فعلية (حرفان أو أكثر).
 */
export function joinBrokenLetters(s) {
  const parts = String(s || '').split(/(\s+)/);
  const out = [];
  let lastWord = -1;
  for (let i = 0; i < parts.length; i++) {
    const tok = parts[i];
    if (!tok) continue;
    if (/^\s+$/.test(tok)) { out.push(tok); continue; }
    const single = AR_RE.test(tok) && tok.length === 1;
    if (single) {
      const prev = lastWord >= 0 ? out[lastWord] : '';
      let j = i + 1;
      while (j < parts.length && /^\s+$/.test(parts[j])) j++;
      const next = j < parts.length ? parts[j] : '';
      const prevOk = prev && AR_RE.test(prev.slice(-1)) && prev.length >= 2 && !/[،.:؛!؟»)]$/.test(prev);
      const nextOk = next && AR_RE.test(next[0]) && next.length >= 2;

      if (HEAD_LETTERS.has(tok) && nextOk) {
        out.push(tok + next);
        parts[j] = '';
        lastWord = out.length - 1;
        continue;
      }
      if (TAIL_LETTERS.has(tok) && prevOk) {
        out[lastWord] = prev + tok;
        continue;
      }
    }
    out.push(tok);
    lastWord = out.length - 1;
  }
  return out.join('');
}

/** تبديل «ال» بـ«لا» داخل الكلمة، بالقاموس وحده: الناتج موجود والأصل غير موجود. */
export function applyLexicon(s) {
  if (!lexiconLoaded()) return String(s || '');
  return String(s || '').replace(/[\u0621-\u064A\u064B-\u0652\u0670\u0640]+/g, (w) => fixWordLexicon(w));
}

/** الإصلاح الكامل لنص مستخرج من PDF */
export function repairPdfText(s) {
  let out = String(s || '');
  out = fixLamAlef(out);
  out = fixReversedLamHamza(out);
  out = fixReversedLamAlef(out);
  out = fixStandaloneAlefLam(out);
  out = fixAllahSequence(out);
  out = applyLexicon(out);
  out = fixSplitTanween(out);
  out = fixShiftedTanween(out);
  out = dropStrayMarks(out);
  out = splitArabicDigits(out);
  out = joinBrokenLetters(out);
  return out.replace(/\s{2,}/g, ' ').trim();
}

/**
 * حذف الرؤوس والتذييلات المتكررة بين الصفحات.
 * blocks: [{ text, page }] — يُحذف النص القصير الذي يتكرر في ٣ صفحات أو أكثر
 * بعد تطبيع الأرقام (أرقام الصفحات تختلف من صفحة لأخرى).
 */
export function dropRunningHeads(blocks, minPages = 3) {
  const norm = (t) => String(t || '')
    .replace(/[0-9٠-٩]+/g, '#')
    .replace(/[IVXLCDM]{1,7}\b/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
  const pages = new Set(blocks.map(b => b.page).filter(p => p != null));
  const seen = new Map();
  for (const b of blocks) {
    if (!b.text || b.text.length > 80) continue;
    const k = norm(b.text);
    if (!k) continue;
    if (!seen.has(k)) seen.set(k, new Set());
    seen.get(k).add(b.page);
  }
  const limit = Math.max(minPages, Math.ceil(pages.size * 0.25));
  const running = new Set();
  for (const [k, ps] of seen) if (ps.size >= limit) running.add(k);
  return blocks.filter(b => !(b.text && b.text.length <= 80 && running.has(norm(b.text))));
}
