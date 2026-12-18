// تطبيع النص قبل إرساله إلى محرّك الصوت: الاختصارات اللاتينية، ثم الأرقام والنسب والتواريخ.
// الهدف: ألا يصل إلى المحرّك رقم خام ولا اختصار لاتيني، فلا يقرأ «PDF» كلمةً واحدة ولا «٢٫٤» بلا فاصلة.
import { speakableNumbers } from './textfix.js';
import { tafqeet } from './tafqit.js';

// اختصارات صيغ الملفات والوحدات الشائعة في المستندات العربية، بحروف تُنطق عربية.
const ACRONYMS = [
  [/\bPDFs?\b/g, 'بي دي إف'],
  [/\bDOCX\b/g, 'دي أو سي إكس'],
  [/\bDOC\b/g, 'دوك'],
  [/\bXLSX\b/g, 'إكس إل إس إكس'],
  [/\bXLS\b/g, 'إكس إل إس'],
  [/\bPPTX\b/g, 'بي بي تي إكس'],
  [/\bPPT\b/g, 'بي بي تي'],
  [/\bCSV\b/g, 'سي إس في'],
  [/\bHTML?\b/g, 'إتش تي إم إل'],
  [/\bOCR\b/g, 'أو سي آر'],
  [/\bISBN\b/g, 'آي إس بي إن'],
  [/\bURL\b/g, 'رابط'],
  [/\bAPI\b/g, 'إيه بي آي'],
  [/\bGB\b/g, 'جيجابايت'],
  [/\bMB\b/g, 'ميجابايت'],
  [/\bKB\b/g, 'كيلوبايت'],
];

export function expandAcronyms(text) {
  let s = String(text || '');
  for (const [re, word] of ACRONYMS) s = s.replace(re, word);
  return s;
}

/** النص كما يُنطق: اختصارات عربية، وأرقام وكسور ونسب وتواريخ بكلمات فصحى مشكَّلة. */
export function forSpeech(text) {
  const src = String(text || '');
  if (!src.trim()) return '';
  return tafqeet(speakableNumbers(expandAcronyms(src)));
}
