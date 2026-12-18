// ترتيب القراءة المنطقي: أعمدة، عناوين، فقرات، جداول
import { splitSentences, arabicRatio, mirrorBrackets } from './textfix.js';

const END_RE = /[.؟!?:…؛]$/;
const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

// ---- كشف الأعمدة عبر إسقاط أفقي ----
function findGutters(items, pageW) {
  const BINS = 120, cover = new Array(BINS).fill(0);
  for (const it of items) {
    const a = Math.max(0, Math.floor((it.x / pageW) * BINS));
    const b = Math.min(BINS - 1, Math.ceil(((it.x + it.w) / pageW) * BINS));
    for (let i = a; i <= b; i++) cover[i] = 1;
  }
  const gutters = [];
  let start = -1;
  for (let i = 1; i < BINS - 1; i++) {
    if (!cover[i]) { if (start < 0) start = i; }
    else if (start >= 0) { if (i - start >= 8) gutters.push([start / BINS, i / BINS]); start = -1; }
  }
  if (start >= 0 && BINS - 1 - start >= 8) gutters.push([start / BINS, (BINS - 1) / BINS]);
  return gutters.filter(([a, b]) => {
    const mid = ((a + b) / 2) * pageW;
    const right = items.filter(i => i.x + i.w <= mid).length;
    const left = items.filter(i => i.x >= mid).length;
    return right > items.length * 0.15 && left > items.length * 0.15;
  });
}

// ---- بناء نص السطر وخلاياه ----
// items: عناصر السطر بإحداثياتها. الملفات قد تخزّن RTL بترتيب بصري (يسار→يمين)،
// فنقلبه إلى الترتيب المنطقي، ونستخدم عناصر المسافة الصريحة أو الفجوات الكبيرة لبناء الكلمات.
function buildLine(rawItems, size) {
  const items = rawItems.filter(i => (i.str || '').length > 0);
  const real = items.filter(i => i.str.trim().length);
  if (!real.length) return null;
  const rtl = arabicRatio(real.map(i => i.str).join('')) > 0.4;

  let seq = [...items].sort((a, b) => a.x - b.x); // بصري: يسار → يمين
  let reversed = false;
  if (rtl && real.length > 2) {
    let asc = 0;
    for (let i = 1; i < real.length; i++) if (real[i].x > real[i - 1].x) asc++;
    if (asc / (real.length - 1) > 0.55) { seq = seq.reverse(); reversed = true; } // كان بصريًا → نقرأه منطقيًا
  }

  let text = '';
  let pendingSpace = false;
  let prev = null;
  const cells = [];
  let cur = null;
  for (const it of seq) {
    if (!it.str.trim()) { pendingSpace = true; if (cur && cur.text) cur.end = it.x + it.w; continue; }
    const gap = prev ? (rtl ? prev.x - (it.x + it.w) : it.x - (prev.x + prev.w)) : 0;
    const bigGap = prev && gap > Math.max(12, size * 2.1);
    const space = pendingSpace || bigGap;
    text += (space && text ? ' ' : '') + it.str;
    if (!cur || bigGap) {
      if (cur && cur.text.trim()) cells.push(cur);
      cur = { x: it.x, end: it.x + it.w, text: it.str };
    } else {
      cur.text += (space ? ' ' : '') + it.str;
      cur.end = rtl ? Math.min(cur.end, it.x) : Math.max(cur.end, it.x);
    }
    prev = it;
    pendingSpace = false;
  }
  if (cur && cur.text.trim()) cells.push(cur);
  const fix = t => {
    let x = t.replace(/\s+/g, ' ').trim();
    if (reversed) x = mirrorBrackets(x);
    return x;
  };
  const cleanCells = cells.map(c => ({ x: Math.round(c.x), text: fix(c.text) })).filter(c => c.text);
  return { text: fix(text), rtl, cells: cleanCells, size };
}

// ---- بناء كتل صفحة واحدة ----
export function pageToBlocks(page, pageNum) {
  const blocks = [];
  const items = (page.items || []).filter(i => (i.str || '').length);
  if (!items.length) return blocks;
  const sizeMed = median(items.map(i => i.size)) || 10;

  const gutters = findGutters(items.filter(i => i.str.trim()), page.width);
  let groups;
  if (gutters.length) {
    let best = gutters[0];
    for (const g of gutters) if (g[1] - g[0] > best[1] - best[0]) best = g;
    const mid = ((best[0] + best[1]) / 2) * page.width;
    // العربي يُقرأ من اليمين: العمود الأيمن أولًا
    groups = [items.filter(i => i.x + i.w / 2 > mid), items.filter(i => i.x + i.w / 2 <= mid)].filter(g => g.length > 2);
    if (!groups.length) groups = [items];
  } else groups = [items];

  for (const g of groups) blocks.push(...linesToBlocks(g, pageNum, sizeMed));
  return blocks;
}

function linesToBlocks(items, pageNum, sizeMed) {
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  for (const it of sorted) {
    const tol = Math.max(2.5, it.size * 0.45);
    const last = rows[rows.length - 1];
    if (last && Math.abs(it.y - last.y) <= tol) { last.items.push(it); last.size = Math.max(last.size, it.size); last.bold = last.bold || it.bold; }
    else rows.push({ y: it.y, size: it.size, bold: it.bold, items: [it] });
  }
  const lines = rows.map(r => {
    const ln = buildLine(r.items, r.size);
    if (!ln) return null;
    ln.y = r.y; ln.bold = r.bold;
    return ln;
  }).filter(Boolean);

  const blocks = [];
  let para = null, tableRun = [], lastLine = null;

  const flushPara = () => { if (para) { blocks.push(para); para = null; } };

  const isTableRow = (ln) => ln.cells.length >= 2 && ln.cells.length <= 8;

  const flushTable = () => {
    const run = tableRun.filter(l => l.cells.length >= 2);
    tableRun = [];
    if (!run.length) return;
    const counts = run.map(r => r.cells.length);
    const width = Math.max(...counts);
    // جدول حقيقي: صفان على الأقل بنفس عدد الأعمدة تقريبًا
    const consistent = run.length >= 2 && counts.filter(c => c >= width - 1).length >= 2;
    if (consistent) {
      const rowsArr = run.map(r => {
        const cells = r.cells.map(c => c.text);
        while (cells.length < width) cells.push('');
        return cells.slice(0, width);
      });
      const first = run[0];
      const isHeader = first.bold || (rowsArr[0].every(c => c.length <= 26) &&
        rowsArr.slice(1).some(r => r.some(c => /^[0-9٠-٩.,%٪\-]+$/.test(c))));
      blocks.push({
        kind: 'table', page: pageNum,
        table: { header: isHeader ? rowsArr[0] : null, rows: isHeader ? rowsArr.slice(1) : rowsArr, cols: width },
        text: rowsArr.flat().join(' '),
      });
    } else {
      for (const r of run) {
        const t = r.text;
        if (!t) continue;
        if (para) { para.text += ' ' + t; } else para = { kind: 'para', page: pageNum, text: t, size: r.size };
      }
    }
  };

  for (const ln of lines) {
    if (isTableRow(ln) && ln.text.length > 2) {
      // نتحقق من محاذاة الأعمدة مع السطر السابق
      const prevRow = tableRun[tableRun.length - 1];
      const aligned = !prevRow || prevRow.cells.some(pc => ln.cells.some(c => Math.abs(c.x - pc.x) < 18));
      if (aligned) { flushPara(); tableRun.push(ln); lastLine = ln; continue; }
      flushTable();
    }
    flushTable();

    const isHeading = (ln.size > sizeMed * 1.18 || (ln.bold && ln.text.length < 70)) &&
      ln.text.length < 110 && !END_RE.test(ln.text);
    if (isHeading) {
      flushPara();
      const lvl = ln.size > sizeMed * 1.7 ? 1 : ln.size > sizeMed * 1.3 ? 2 : 3;
      blocks.push({ kind: 'heading', level: lvl, page: pageNum, text: ln.text });
      lastLine = ln;
      continue;
    }
    if (!para) para = { kind: 'para', page: pageNum, text: ln.text, size: ln.size };
    else {
      const gap = lastLine ? ln.y - lastLine.y : 0;
      const joins = !END_RE.test(para.text) && gap < ln.size * 2.1;
      if (joins) {
        if (/[ـ-]$/.test(para.text)) para.text = para.text.replace(/[ـ-]$/, '') + ln.text;
        else para.text += ' ' + ln.text;
      } else { blocks.push(para); para = { kind: 'para', page: pageNum, text: ln.text, size: ln.size }; }
    }
    lastLine = ln;
  }
  flushPara(); flushTable();
  return blocks;
}

// ---- تحويل كتلة إلى مقاطع قراءة ----
export function blockSegments(block, docId, blockIdx, opts = {}) {
  const segs = [];
  const push = (text, kind, extra = {}) => {
    const t = (text || '').trim();
    if (t) segs.push({ kind, text: t, blockIdx, ...extra });
  };
  if (block.kind === 'heading') push(block.text.replace(/\s+/g, ' '), 'heading');
  else if (block.kind === 'para' || block.kind === 'quote' || block.kind === 'listitem')
    for (const s of splitSentences(block.text)) push(s, 'text');
  else if (block.kind === 'table') {
    const t = block.table;
    const head = t.header && t.header.length ? t.header : null;
    if (block.caption) push(block.caption, 'caption');
    // خلية خلية (الافتراضي) أو صفًّا صفًّا حسب الإعداد
    const cells = opts.tableCells !== false;
    for (let r = 0; r < t.rows.length; r++) {
      if (!cells) {
        const vals = [];
        for (let c = 0; c < t.cols; c++) {
          const v = (t.rows[r][c] || '').trim();
          if (v) vals.push(v);
        }
        if (vals.length) push(vals.join('، '), 'row', { r, cells: vals.length });
        continue;
      }
      for (let c = 0; c < t.cols; c++) {
        const val = (t.rows[r][c] || '').trim();
        if (!val) continue;
        const label = head && head[c] ? head[c].replace(/\s+/g, ' ').trim() : `العمود ${c + 1}`;
        push(`${label}: ${val}`, 'cell', { r, c, label, value: val });
      }
    }
  } else if (block.kind === 'image') {
    push(block.desc || 'صورة في المستند.', 'image');
    if (block.ocrText) for (const s of splitSentences(block.ocrText)) push(s, 'ocr');
  } else if (block.kind === 'list') {
    for (const it of block.items || []) for (const s of splitSentences(it)) push(s, 'text');
  }
  return segs;
}

export function buildDoc(pages, opts = {}) {
  let blocks = [];
  pages.forEach((p, i) => {
    const bs = pageToBlocks(p, i + 1);
    const prev = blocks[blocks.length - 1];
    if (prev && bs.length && prev.kind === 'para' && bs[0].kind === 'para' && !END_RE.test(prev.text)) {
      prev.text += ' ' + bs[0].text;
      bs.shift();
    }
    blocks.push(...bs);
  });
  blocks = blocks.filter(b => (b.kind === 'table' || b.kind === 'image') ? true : (b.text || '').trim().length > 1);
  if (opts.skipRunningHeads) blocks = dropRunningHeads(blocks);
  return blocks;
}

// حذف الرؤوس والتذييلات المتكررة (نفس النص في ٣ صفحات أو أكثر)
export function dropRunningHeads(blocks) {
  const count = new Map();
  for (const b of blocks) {
    if (b.kind !== 'para' && b.kind !== 'heading') continue;
    const k = (b.text || '').trim();
    if (k.length > 80) continue;
    count.set(k, (count.get(k) || 0) + 1);
  }
  return blocks.filter(b => {
    if (b.kind !== 'para' && b.kind !== 'heading') return true;
    return (count.get((b.text || '').trim()) || 0) < 3;
  });
}
