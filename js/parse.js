// استيراد الملفات: PDF وWord والصور — كل التحليل على الجهاز
import { repairArabic, looksReversed, splitSentences, arabicRatio, arNum } from './textfix.js';
import { buildDoc, blockSegments } from './order.js';
import { repairPdfText, dropRunningHeads } from './pdftext.js';
import { loadLexicon } from './lexicon.js';
import { ocrImage } from './ocr.js';
import { S } from './state.js';

let pdfjsP = null;
async function pdfjs() {
  if (pdfjsP) return pdfjsP;
  pdfjsP = (async () => {
    const lib = await import('../vendor/pdfjs/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
    return lib;
  })();
  return pdfjsP;
}

const clean = s => (s || '').replace(/\s+/g, ' ').trim();
const MARK_RE = /^[\u064B-\u0652\u0670\u0653-\u0655\u06D6-\u06ED\u0656-\u065F]+$/;
const isMark = s => MARK_RE.test(s);

// ============ PDF ============
export async function parsePdf(arrayBuffer, { onProgress = () => {}, rawText = false } = {}) {
  const lib = await pdfjs();
  // القاموس يُحمَّل مرة واحدة عند أول مستند PDF، لا في كل قراءة
  if (!rawText) { try { await loadLexicon(); } catch (e) {} }
  const task = lib.getDocument({ data: arrayBuffer, isEvalSupported: false, useSystemFonts: true });
  const pdf = await task.promise;
  const pages = [];
  const ocrPages = [];
  const stats = { repairedItems: 0, scannedPages: 0, totalPages: pdf.numPages };
  const OCR_CAP = 15;

  for (let p = 1; p <= pdf.numPages; p++) {
    onProgress(Math.round(((p - 1) / pdf.numPages) * 85), `تحليل الصفحة ${arNum(p)} من ${arNum(pdf.numPages)}`);
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const styles = tc.styles || {};
    // قرار الاتجاه على مستوى الصفحة كلها، لا على عنصر واحد: الأصل ألا نعكس
    const reversePage = looksReversed(tc.items.map(x => x.str || '').join(' '));
    const items = [];
    const marks = [];
    for (const it of tc.items) {
      if (!it.str) continue;
      const tr = it.transform;
      const size = Math.hypot(tr[2], tr[3]) || Math.abs(tr[3]) || 10;
      const fam = (styles[it.fontName] || {}).fontFamily || it.fontName || '';
      const bold = /bold|black|heavy|demi|semibold/i.test(fam);
      // عناصر المسافة نحتفظ بها كعلامات لبناء حدود الكلمات
      if (!it.str.trim()) {
        items.push({ str: ' ', x: tr[4], y: vp.height - tr[5], w: it.width || 0, size, bold, space: true });
        continue;
      }
      // التشكيل الذي يخرج عنصرًا مستقلًا في PDF يكون غالبًا في موضع مشوّش، فنتجاهله
      if (isMark(it.str)) continue;
      const rep = repairArabic(it.str, reversePage);
      if (rep.fixed) stats.repairedItems++;
      items.push({ str: rep.text, x: tr[4], y: vp.height - tr[5], w: it.width || 0, size, bold });
    }
    // إلحاق علامات التشكيل بأقرب حرف
    for (const m of marks) {
      let best = null, bd = 1e9;
      for (const it of items) {
        if (it.space) continue;
        const inside = m.x >= it.x - 1 && m.x <= it.x + it.w + 1;
        const center = Math.abs(m.x - (it.x + it.w / 2));
        const d = inside ? center * 0.5 : center;
        if (d < bd) { bd = d; best = it; }
      }
      if (best && bd < best.size) { best.str += m.str; best.w = Math.max(best.w, m.x + m.w - best.x); }
    }
    const charCount = items.reduce((a, i) => a + i.str.length, 0);

    if (charCount < 25 && p <= OCR_CAP) {
      // صفحة بلا طبقة نص (سكان) → OCR على الجهاز
      stats.scannedPages++;
      ocrPages.push(p);
      onProgress(Math.round(((p - 0.4) / pdf.numPages) * 85), `صفحة ${arNum(p)} مصوّرة — قراءة بصرية على الجهاز`);
      try {
        const r = await renderAndOcr(page, vp);
        if (r.ocr.lines.length) pages.push(ocrToPage(r, vp));
        else pages.push({ width: vp.width, height: vp.height, items: [] });
      } catch (e) {
        console.warn('OCR page failed', p, e);
        pages.push({ width: vp.width, height: vp.height, items: [] });
      }
    } else {
      pages.push({ width: vp.width, height: vp.height, items });
    }
    page.cleanup();
  }

  onProgress(90, 'ترتيب القراءة');
  const skipRunningHeads = S.settings.skipRunning !== false;
  let blocks = buildDoc(pages, { skipRunningHeads });
  // إصلاح نص PDF: لام-ألف مكسورة، حروف مبتورة، أرقام ملتصقة، رؤوس متكررة
  if (!rawText) {
    blocks = blocks.map(b => (b.text ? { ...b, text: repairPdfText(b.text) } : b));
    if (skipRunningHeads) blocks = dropRunningHeads(blocks);
  }
  onProgress(100, 'تم');
  return { blocks, pages: pdf.numPages, stats };
}

async function renderAndOcr(page, vp) {
  const scale = Math.min(2.2, 2200 / Math.max(vp.width, vp.height));
  const v2 = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(v2.width);
  canvas.height = Math.floor(v2.height);
  await page.render({ canvasContext: canvas.getContext('2d'), viewport: v2 }).promise;
  const ocr = await ocrImage(canvas);
  return { ocr, scale };
}

function ocrToPage({ ocr, scale }, vp) {
  const items = ocr.lines.map(l => ({
    str: l.text,
    x: l.x / scale,
    y: l.y / scale,
    w: Math.max(8, (l.x1 - l.x) / scale),
    size: Math.max(8, (l.h || 14) / scale),
    bold: false,
  }));
  return { width: vp.width, height: vp.height, items };
}

// ============ Word (.docx) ============
export async function parseDocx(arrayBuffer, { onProgress = () => {}, storeImage = null } = {}) {
  onProgress(10, 'قراءة ملف Word');
  const result = await mammoth.convertToHtml(
    { arrayBuffer },
    {
      styleMap: [
        "p[style-name='Title'] => h1:fresh",
        "p[style-name='Heading 1'] => h1:fresh",
        "p[style-name='Heading 2'] => h2:fresh",
        "p[style-name='Heading 3'] => h3:fresh",
        "p[style-name='عنوان 1'] => h1:fresh",
        "p[style-name='عنوان 2'] => h2:fresh",
        "p[style-name='عنوان 3'] => h3:fresh",
      ],
      convertImage: mammoth.images.imgElement(async img => {
        const b64 = await img.read('base64');
        return { src: `data:${img.contentType};base64,${b64}` };
      }),
    }
  );
  onProgress(60, 'ترتيب المحتوى');
  const doc = new DOMParser().parseFromString(result.value, 'text/html');
  const blocks = [];
  let imgN = 0;

  const walk = async (node) => {
    for (const el of node.children) {
      const tag = el.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        blocks.push({ kind: 'heading', level: +tag[1], text: clean(el.textContent) });
      } else if (tag === 'p') {
        const txt = clean(el.textContent);
        const img = el.querySelector('img');
        if (img && img.src) {
          const b = await imageBlock(img.src, ++imgN, storeImage);
          if (b) blocks.push(b);
        }
        if (txt) blocks.push({ kind: 'para', text: txt });
      } else if (tag === 'ul' || tag === 'ol') {
        for (const li of el.querySelectorAll(':scope > li')) {
          const t = clean(li.textContent);
          if (t) blocks.push({ kind: 'listitem', text: t });
        }
      } else if (tag === 'table') {
        const rows = [];
        let header = null;
        for (const tr of el.querySelectorAll('tr')) {
          const cells = [...tr.children].map(td => clean(td.textContent));
          if (!cells.length) continue;
          const allTh = [...tr.children].every(td => td.tagName.toLowerCase() === 'th');
          if (!header && allTh) { header = cells; continue; }
          rows.push(cells);
        }
        if (rows.length) {
          const cols = Math.max(...rows.map(r => r.length), header ? header.length : 0);
          const norm = rows.map(r => { const x = [...r]; while (x.length < cols) x.push(''); return x; });
          if (!header && norm.length > 1 && norm[0].every(c => c.length > 0 && c.length <= 26) &&
              norm.slice(1).some(r => r.some(c => /^[0-9٠-٩.,%٪\-]+$/.test(c)))) header = norm.shift();
          blocks.push({
            kind: 'table',
            table: { header: header ? header : null, rows: norm, cols },
            text: norm.flat().join(' '),
          });
        }
      } else if (tag === 'img') {
        const b = await imageBlock(el.src, ++imgN, storeImage);
        if (b) blocks.push(b);
      } else if (tag === 'blockquote') {
        blocks.push({ kind: 'quote', text: clean(el.textContent) });
      } else if (['div', 'section', 'article', 'body'].includes(tag)) {
        await walk(el);
      }
    }
  };
  await walk(doc.body);
  onProgress(100, 'تم');
  return { blocks: blocks.filter(b => (b.kind === 'table' || b.kind === 'image') || (b.text || '').length > 0), stats: { warnings: result.messages.length } };
}

async function imageBlock(dataUrl, n, storeImage) {
  if (!dataUrl || !dataUrl.startsWith('data:')) return null;
  const m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl);
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: m[1] });
  let imageId = null;
  if (storeImage) imageId = await storeImage(blob);
  return {
    kind: 'image', imageId,
    desc: `صورة داخل المستند رقم ${n}.`,
    ocrText: '', imgType: 'صورة داخل المستند', w: 0, h: 0,
  };
}

// ============ صور (كاميرا أو ملفات) ============
export async function parseImageFile(file, { onProgress = () => {}, storeImage = null } = {}) {
  onProgress(5, 'فتح الصورة');
  const bmp = await loadBitmap(file);
  const { w, h } = bmp;
  onProgress(15, 'قراءة النص داخل الصورة على الجهاز');
  const ocr = await ocrImage(bmp.source);
  onProgress(80, 'ترتيب النص');
  const lines = ocr.lines.sort((a, b) => a.y - b.y || b.x - a.x);
  const paras = [];
  let cur = null;
  let lastY = null;
  for (const l of lines) {
    if (lastY != null && Math.abs(l.y - lastY) > Math.max(14, (l.h || 20) * 1.7)) { if (cur) paras.push(cur); cur = null; }
    cur = cur ? cur + ' ' + l.text : l.text;
    lastY = l.y;
  }
  if (cur) paras.push(cur);

  const blocks = [];
  blocks.push({
    kind: 'image',
    imageId: storeImage ? await storeImage(file) : null,
    src: bmp.dataUrl,
    w, h,
    imgType: describeType(lines.length, ocr.conf),
    desc: buildDesc(w, h, lines.length, ocr.conf, paras.length),
    ocrText: paras.join('\n'),
  });
  for (const p of paras) blocks.push({ kind: 'para', text: p });
  onProgress(100, 'تم');
  return { blocks, pages: 1, stats: { ocrConf: Math.round(ocr.conf), lines: lines.length } };
}

function describeType(nLines, conf) {
  if (nLines >= 6) return 'صفحة ممسوحة أو مستند مصوّر';
  if (nLines > 0) return 'صورة فيها نص';
  return 'صورة بدون نص مقروء';
}

function buildDesc(w, h, nLines, conf, nParas) {
  const shape = h > w * 1.15 ? 'طولية' : w > h * 1.15 ? 'عرضية' : 'مربعة تقريبًا';
  let s = `صورة ${shape} بمقاس ${w} في ${h} بكسل.`;
  s += ` ${describeType(nLines, conf)}`;
  if (nLines) s += `، فيها ${nLines} سطرًا من النص${nParas > 1 ? ` في ${nParas} فقرات` : ''} بدقة تقديرية ${Math.round(conf)} بالمئة.`;
  else s += '، ولم يُعثر فيها على نص يمكن قراءته.';
  return s;
}

async function loadBitmap(file) {
  const dataUrl = await new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = rej;
    fr.readAsDataURL(file);
  });
  const img = await new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = dataUrl;
  });
  // نصغّر الصور الكبيرة جدًا قبل OCR لتسريع المعالجة
  const maxSide = 2400;
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  let source = img;
  let w = img.width, h = img.height;
  if (scale < 1) {
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    source = c; w = c.width; h = c.height;
  }
  return { source, w: img.width, h: img.height, dataUrl };
}

// ============ عام ============
export function detectKind(file) {
  const n = (file.name || '').toLowerCase();
  if (n.endsWith('.pdf') || file.type === 'application/pdf') return 'pdf';
  if (n.endsWith('.docx') || file.type.includes('wordprocessing')) return 'docx';
  if (file.type.startsWith('image/')) return 'image';
  if (n.endsWith('.doc')) return 'doc-unsupported';
  return 'unknown';
}

export async function parseFile(file, kind, hooks) {
  const buf = await file.arrayBuffer();
  if (kind === 'pdf') return parsePdf(buf, hooks);
  if (kind === 'docx') return parseDocx(buf, hooks);
  if (kind === 'image') return parseImageFile(file, hooks);
  throw new Error('نوع الملف غير مدعوم في هذه النسخة');
}

export { blockSegments };
