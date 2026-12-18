// قاموس كلمات عربية لتصحيح «ال» التي أصلها «لا» داخل الكلمة.
// المصدر: CAMeL Arabic Frequency Lists (MSA) — جامعة نيويورك أبوظبي، رخصة CC BY-SA 4.0
//   https://github.com/CAMeL-Lab/Camel_Arabic_Frequency_Lists
// أُضيفت إليه كلمات قائمة FrequencyWords (hermitdave) — المحتوى CC BY-SA 4.0.
// الملف مضغوط gzip ويُحمَّل مرة واحدة عند أول مستند PDF، لا في كل قراءة.

let DICT = null;
let loading = null;
const URL_WORDS = 'data/ar-words.txt.gz';

export function lexiconLoaded() { return !!DICT && DICT.size > 0; }

export function loadLexicon() {
  if (DICT) return Promise.resolve(DICT);
  if (loading) return loading;
  loading = (async () => {
    try {
      if (typeof fetch !== 'function' || typeof DecompressionStream !== 'function') { DICT = new Set(); return DICT; }
      const r = await fetch(URL_WORDS);
      if (!r.ok) throw new Error('lexicon_http_' + r.status);
      const text = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).text();
      DICT = new Set(text.split('\n').filter(Boolean));
    } catch (e) {
      DICT = new Set();
    }
    return DICT;
  })();
  return loading;
}

// أداة التعريف لا تبدأ الكلمة إلا في أولها أو بعد حرف واحد من هذه الحروف
const ARTICLE = /^(ال|وال|فال|بال|كال|لال)/;
const DIA = /[\u064B-\u0652\u0670\u0640]/;

function bare(w) { return String(w || '').replace(DIA, ''); }

/**
 * قاعدة واحدة: إن كانت الكلمة غير موجودة في القاموس، وفيها «ال» ليست أداة تعريف،
 * والنسخة التي فيها «لا» بدلًا منها موجودة في القاموس — نبدّلها. غير ذلك لا نلمس.
 */
export function fixWordLexicon(word) {
  if (!lexiconLoaded()) return word;
  const w = bare(word);
  if (!w || !w.includes('ال')) return word;
  if (DICT.has(w)) return word;
  if (ARTICLE.test(w)) return word;
  const i = w.indexOf('ال');
  if (i < 0) return word;
  const cand = w.slice(0, i) + 'لا' + w.slice(i + 2);
  if (!DICT.has(cand)) return word;
  return cand;
}

export function hasWord(w) { return lexiconLoaded() && DICT.has(bare(w)); }
