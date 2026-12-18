// مسموع — النواة: التوجيه، المكتبة، الاستيراد
import { db, uid } from './db.js';
import { migrateDiag, pingBridge, chunkMaxLearned } from './ttscloud.js';
import { S, loadSettings, saveSetting, applyTheme } from './state.js';
import { h, ico, toast, sheet, closeSheet, fileInput, confirmSheet } from './ui.js';
import { detectKind, parseFile } from './parse.js';
import { blockSegments } from './order.js';
import { Player, onVoicesReady, pickVoice, totalSeconds, openTtsSettings } from './tts.js';
import { fmtRelative, fmtDuration, arNum, normSearch, pluralAr, DOC_FORMS, PICK_FORMS, PAGE_FORMS, ELEM_DESC_FORMS, SCAN_FORMS, SEG_FORMS } from './textfix.js';
import { renderReader, renderElement } from './reader.js';
import { renderSettings } from './settings.js';

const view = () => document.getElementById('view');
const tabbar = () => document.getElementById('tabbar');

// ---------------- الإقلاع ----------------
let selectMode = false;
const picking = new Set();
let booted = false;
export async function boot() {
  if (booted) return;
  booted = true;
  await loadSettings();
  applyTheme();
  S.docs = (await db.all('docs')).sort((a, b) => (b.lastOpenedAt || b.createdAt) - (a.lastOpenedAt || a.createdAt));

  S.player = new Player({
    segment: (i) => {
      S.curSeg = i;
      window.dispatchEvent(new CustomEvent('seg', { detail: i }));
      scheduleSaveProgress();
    },
    state: (p) => window.dispatchEvent(new CustomEvent('playstate', { detail: p })),
    end: () => { toast('وصلت لآخر المستند'); window.dispatchEvent(new CustomEvent('playend')); },
    error: (e) => toast(e === 'not-allowed' ? 'منع المتصفح تشغيل الصوت. اضغط زر التشغيل.' : 'تعذّر تشغيل الصوت'),
    sleep: () => { toast('توقف الصوت حسب مؤقت النوم'); window.dispatchEvent(new CustomEvent('playsleep')); },
    sleepTick: (s) => window.dispatchEvent(new CustomEvent('sleeptick', { detail: s })),
    engine: () => window.dispatchEvent(new CustomEvent('engine')),
    cloudfail: (info) => window.dispatchEvent(new CustomEvent('cloudfail', { detail: info })),
    cloudlate: (sec) => window.dispatchEvent(new CustomEvent('cloudlate', { detail: sec })),
    toastmsg: (t) => toast(t),
  });

  onVoicesReady((vs) => {
    S.voices = vs;
    const v = pickVoice(S.settings.voice);
    if (v) S.player.setVoice(v);
    window.dispatchEvent(new CustomEvent('voices'));
  });
  S.player.setRate(S.settings.rate || 1);
  migrateDiag().catch(() => {});
  pingBridge().catch(() => {});
  chunkMaxLearned().then(m => { S.player._chunkMax = m; }).catch(() => {});

  window.addEventListener('hashchange', route);
  window.addEventListener('tts-nolanguage', () => {
    S.player.stop();
    toast('لا يوجد صوت عربي مثبّت على هذا الجهاز');
    sheet(h('div', {},
      h('h3', { text: 'لا يوجد صوت عربي على هذا الجهاز' }),
      h('div', { class: 'sd', text: 'مسموع يقرأ بالصوت المثبّت في النظام. إذا لم يكن هناك صوت عربي، فلن تُقرأ الحروف (تُقرأ الأرقام فقط بلغة الجهاز).' }),
      h('div', { class: 'note' }, ico('speaker'), h('span', { text: 'الحل: الإعدادات ← الإدارة العامة ← تحويل النص إلى كلام ← المحرك المفضل ← Google، ثم من إعدادات محرك Google: تنزيل بيانات الصوت ← العربية. بعدها اضغط «تحديث الأصوات».' })),
      h('div', { class: 'btnrow' },
        h('button', { class: 'btn plain', onclick: closeSheet, text: 'تمام' }),
        h('button', { class: 'btn primary', onclick: () => { if (!openTtsSettings()) toast('إعدادات النظام ثم اللغة والإدخال ثم تحويل النص إلى كلام'); }, text: 'افتح إعدادات الصوت' })
      )
    ));
  });
  S.ready = true;
  route();
  // داخل نسخة الأندرويد لا يوجد service worker (الملفات محلية أصلًا)
  const isNativeApp = !!window.AndroidTTS;
  if (!isNativeApp && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').then(async () => {
      try {
        const reg = await navigator.serviceWorker.ready;
        const target = navigator.serviceWorker.controller || reg.active;
        if (target) target.postMessage({ type: 'warm' });
      } catch (e) {}
    }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', (ev) => {
      if (ev.data && ev.data.type === 'warmed' && ev.data.left) {
        console.warn('[sw] ملفات لم تُخزَّن:', ev.data.left);
      }
    });
  }
  // فحص تجريبي آلي
  window.__masmo3 = { S, importFiles, db };
  window.__openImport = openImport;
}

function route() {
  const hash = location.hash || '#/library';
  const [path, qs] = hash.slice(2).split('?');
  const parts = path.split('/').filter(Boolean);
  const params = new URLSearchParams(qs || '');
  if (parts[0] === 'reader' && parts[1]) return renderReader(parts[1], params.get('tab') || 'page');
  if (parts[0] === 'element' && parts[1]) return renderElement(parts[1], +parts[2]);
  if (parts[0] === 'settings') return renderSettings();
  return renderLibrary();
}

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}
window.__go = go;

// ---------------- التبويب السفلي ----------------
function renderTabbar(active) {
  const t = tabbar();
  t.innerHTML = '';
  const mk = (id, icon, label, on) => h('button', { class: on ? 'on' : '', onclick: () => (id === 'import' ? openImport() : go('#/' + id)) },
    ico(icon), h('span', { text: label }));
  t.append(mk('library', 'book', 'المكتبة', active === 'library'));
  t.append(mk('import', 'plus', 'استيراد', false));
  t.append(mk('settings', 'gear', 'الإعدادات', active === 'settings'));
  t.hidden = false;
}

// ---------------- المكتبة ----------------
const TYPE_LABEL = { pdf: 'PDF', docx: 'Word', image: 'صورة' };
const BADGE = { pdf: 'PDF', docx: 'DOCX', image: 'IMG' };

function filteredDocs() {
  let d = [...S.docs];
  if (S.filter === 'listening') d = d.filter(x => x.progress && x.progress.seg > 0 && x.status === 'ready');
  else if (S.filter !== 'all') d = d.filter(x => x.type === S.filter);
  if (S.q.trim()) {
    const q = normSearch(S.q);
    d = d.filter(x => normSearch(x.title).includes(q) || (x.searchText || '').includes(q));
  }
  if (S.sort === 'recent') d.sort((a, b) => (b.lastOpenedAt || b.createdAt) - (a.lastOpenedAt || a.createdAt));
  if (S.sort === 'old') d.sort((a, b) => (a.lastOpenedAt || a.createdAt) - (b.lastOpenedAt || b.createdAt));
  if (S.sort === 'name') d.sort((a, b) => a.title.localeCompare(b.title, 'ar'));
  return d;
}

export function docCountLine(n) {
  n = Number(n) || 0;
  if (n === 0) return 'لا توجد مستندات على الجهاز';
  return pluralAr(n, DOC_FORMS) + ' على الجهاز';
}

export function renderLibrary() {
  S.view = 'library';
  document.querySelectorAll('.player').forEach(e => e.remove());
  const v = view();
  v.className = 'view';
  v.innerHTML = '';
  renderTabbar('library');
  const ready = S.docs.filter(d => d.status === 'ready');
  const total = S.docs.length;

  const searchInput = h('input', {
    type: 'search', placeholder: 'ابحث في العناوين أو داخل النصوص', value: S.q,
    oninput: (e) => { S.q = e.target.value; refreshList(); },
  });

  const chips = h('div', { class: 'chips' },
    ...[['all', 'الكل'], ['listening', 'استماع'], ['pdf', 'PDF'], ['docx', 'Word'], ['image', 'صور']].map(([k, l]) =>
      h('button', { class: 'chip' + (S.filter === k ? ' on' : ''), text: l, onclick: () => { S.filter = k; renderLibrary(); } })
    )
  );

  const listWrap = h('div', {});

  const feat = featuredDoc();
  const featEl = feat ? h('div', { class: 'featured' },
    h('div', { class: 'fmark', text: 'متابعة الاستماع' }),
    h('div', { class: 'fbody' },
      h('div', { class: 'ftitle', text: feat.title }),
      h('div', { class: 'fmeta', text: `${arNum(Math.round((feat.progress?.pct || 0) * 100))}٪ مستمع، باقي ${fmtDuration((feat.seconds || 0) * (1 - (feat.progress?.pct || 0)))}` })
    ),
    h('div', { class: 'fplay-row' },
      h('div', { class: 'fbar' }, h('i', { style: { width: Math.max(4, (feat.progress?.pct || 0) * 100) + '%' } })),
      h('button', { class: 'fplay', onclick: () => go(`#/reader/${feat.id}`), 'aria-label': 'متابعة الاستماع' }, ico('play'))
    )
  ) : null;

  const refreshList = () => {
    listWrap.innerHTML = '';
    const docs = filteredDocs();
    if (!docs.length) {
      listWrap.append(h('div', { class: 'empty' },
        h('div', { class: 'ei' }, ico('book')),
        h('h3', { text: S.docs.length ? 'لا توجد نتائج مطابقة' : 'المكتبة فارغة' }),
        h('p', { text: S.docs.length ? 'جرّب كلمة أخرى أو غيّر الفلتر.' : 'ابدأ باستيراد ملف PDF أو Word أو صورة، وسيُقرأ كل شيء بالصوت دون إنترنت.' }),
        h('div', { class: 'btnrow', style: { marginTop: '16px' } },
          h('button', { class: 'btn primary', onclick: openImport }, 'استيراد ملف'))
      ));
      return;
    }
    const wrap = h('div', { class: 'docs' });
    for (const d of docs) wrap.append(docRow(d));
    listWrap.append(wrap);
  };

  const libNodes = [
    h('div', { class: 'hdr' },
      h('div', { class: 'avatar', text: 'م' }),
      h('div', { class: 'titles' },
        h('h1', { text: 'مكتبتي' }),
        h('div', { class: 'sub' }, h('span', { text: docCountLine(total) }), h('i', { class: 'dot' }))
      ),
      h('button', { class: 'btn plain', style: { fontSize: '12px', padding: '6px 10px' },
        onclick: () => { selectMode = !selectMode; picking.clear(); renderLibrary(); } },
        h('span', { text: selectMode ? 'إلغاء التحديد' : 'تحديد' }))
    ),
    h('div', { class: 'search' }, ico('search', 'si'), searchInput),
    chips,
    featEl,
    h('div', { class: 'sect' },
      h('h2', { text: 'مؤخرًا' }),
      h('button', {
        class: 'sort', onclick: () => {
          S.sort = S.sort === 'recent' ? 'name' : S.sort === 'name' ? 'old' : 'recent';
          renderLibrary();
        },
      }, h('span', { text: 'ترتيب: ' + (S.sort === 'recent' ? 'الأحدث' : S.sort === 'old' ? 'الأقدم' : 'الأبجدي') }), ico('list'))
    ),
    listWrap,
    selectMode ? h('div', { class: 'pickbar' },
      h('div', { class: 'pcount', text: pluralAr(picking.size, PICK_FORMS) }),
      h('button', { class: 'btn primary', onclick: deletePicked }, ico('trash'), h('span', { text: 'حذف' })),
      h('button', { class: 'btn plain', onclick: () => { selectMode = false; picking.clear(); renderLibrary(); } }, h('span', { text: 'إلغاء' }))
    ) : null,
  ];
  // نستبعد أي عنصر فارغ (مثل الكارت المميز عند عدم وجود مستند) حتى لا يظهر نص null
  libNodes.filter(Boolean).forEach(n => v.append(n));
  refreshList();
}

function featuredDoc() {
  const ready = S.docs.filter(d => d.status === 'ready');
  if (!ready.length) return null;
  const inProg = ready.filter(d => (d.progress?.pct || 0) > 0.005 && (d.progress?.pct || 0) < 0.995);
  inProg.sort((a, b) => (b.progress?.updatedAt || 0) - (a.progress?.updatedAt || 0));
  return inProg[0] || ready[0];
}

function docRow(d) {
  const meta = [];
  meta.push(h('span', { class: 'pill', text: `${TYPE_LABEL[d.type] || d.type}، ${d.pages ? pluralAr(d.pages, PAGE_FORMS) : pluralAr(d.blocksCount || 0, SEG_FORMS)}` }));
  if (d.notes && d.notes.elements) meta.push(h('span', { text: pluralAr(d.notes.elements, ELEM_DESC_FORMS) }));
  if (d.type === 'image' && d.notes && d.notes.ocrConf) meta.push(h('span', { text: `OCR عربي ${arNum(d.notes.ocrConf)}٪` }));
  if (d.type === 'pdf' && d.notes && d.notes.scannedPages) meta.push(h('span', { text: pluralAr(d.notes.scannedPages, SCAN_FORMS) }));
  const stateTxt = d.status === 'ready' ? 'جاهز' : d.status === 'processing' ? 'قيد التحليل' : 'متوقف';
  const isPicked = picking.has(d.id);
  let pressTimer = null;
  return h('div', {
    class: 'doc' + (isPicked ? ' picked' : ''),
    onclick: () => {
      if (selectMode) { togglePick(d.id); return; }
      if (d.status === 'processing') { toast('الملف قيد التحليل الآن'); return; }
      go(`#/reader/${d.id}`);
    },
    onpointerdown: () => { pressTimer = setTimeout(() => { if (!selectMode) { selectMode = true; picking.clear(); } togglePick(d.id); }, 550); },
    onpointerup: () => clearTimeout(pressTimer),
    onpointercancel: () => clearTimeout(pressTimer),
    onpointerleave: () => clearTimeout(pressTimer),
    oncontextmenu: (e) => { e.preventDefault(); if (!selectMode) { selectMode = true; picking.clear(); } togglePick(d.id); },
  },
    h('div', { class: 'badge ' + d.type, text: BADGE[d.type] || 'FILE' }),
    h('div', { class: 'info' },
      h('div', { class: 'name', text: d.title }),
      h('div', { class: 'meta' }, h('span', { class: 'state ' + d.status, text: stateTxt }), ...meta)
    ),
    h('div', { class: 'when', text: fmtRelative(d.lastOpenedAt || d.createdAt) }),
    selectMode
      ? h('div', { class: 'pick' + (isPicked ? ' on' : ''), 'aria-hidden': 'true' })
      : null
  );
}

// ---------------- الاستيراد ----------------
export function openImport() {
  const opt = (icon, title, desc, onclick) => h('button', { class: 'opt', onclick },
    h('div', { class: 'oi' }, ico(icon)),
    h('div', {}, h('div', { class: 'ot', text: title }), h('div', { class: 'od', text: desc })),
    h('div', { class: 'arr' }, ico('arrow'))
  );
  sheet(h('div', {},
    h('h3', { text: 'استيراد' }),
    h('div', { class: 'sd', text: 'تُحلَّل كل الملفات على جهازك، ولا يُرفع أي شيء إلى أي سيرفر.' }),
    opt('doc', 'ملف PDF', 'بطبقة النص، والصفحات الممسوحة تُقرأ بصريًا على الجهاز', () => { closeSheet(); pickFiles('.pdf,application/pdf'); }),
    opt('doc', 'ملف Word', 'صيغة .docx مع العناوين والقوائم والجداول', () => { closeSheet(); pickFiles('.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document'); }),
    opt('camera', 'صورة بالكاميرا', 'صوّر الصفحة والنص العربي يتقرأ على الجهاز', () => { closeSheet(); pickFiles('image/*', 'environment'); }),
    opt('image', 'صورة من الملفات', 'PNG أو JPG أو WebP', () => { closeSheet(); pickFiles('image/*'); })
  ));
}

function pickFiles(accept, capture) {
  fileInput(accept, (f) => importFiles([f]), capture);
}

export async function importFiles(files) {
  const arr = [...files];
  for (const f of arr) await importOne(f);
  renderLibrary();
}

async function importOne(file) {
  const kind = detectKind(file);
  if (kind === 'doc-unsupported') { toast('ملفات .doc القديمة غير مدعومة، حوّلها إلى .docx أولًا'); return; }
  if (kind === 'unknown') { toast('هذا النوع غير مدعوم في هذه النسخة'); return; }

  const id = uid('doc');
  const doc = {
    id, title: (file.name || 'مستند').replace(/\.[^.]+$/, ''), type: kind,
    size: file.size, status: 'processing', createdAt: Date.now(), lastOpenedAt: Date.now(),
    progress: { seg: 0, pct: 0, updatedAt: Date.now() },
    blocksCount: 0, chars: 0, seconds: 0, searchText: '', pages: 0, notes: {},
  };
  await db.put('docs', doc);
  S.docs.unshift(doc);
  renderLibrary();

  const box = sheet(h('div', {},
    h('h3', { text: doc.title }),
    h('div', { class: 'sd', text: 'جارٍ التحليل على الجهاز…' }),
    h('div', { class: 'progress-line' }, h('div', { class: 'pb' }, h('i')), h('span', { class: 'pct2', text: '٠٪' })),
    h('div', { class: 'note' }, ico('lock'), h('span', { text: 'المعالجة كلها محلية. الملف لا يغادر جهازك.' }))
  ), { dismissable: false });
  const bar = box.querySelector('.pb i');
  const pctEl = box.querySelector('.pct2');
  const setP = (p, msg) => {
    bar.style.width = Math.max(3, p) + '%';
    pctEl.textContent = arNum(Math.round(p)) + '٪';
    if (msg) box.querySelector('.sd').textContent = msg;
  };

  const storeImage = async (blob) => {
    const bid = uid('img');
    await db.put('blobs', { id: bid, blob });
    return bid;
  };

  try {
    const res = await parseFile(file, kind, { onProgress: setP, storeImage });
    setP(94, 'تجهيز المكتبة');
    const blocks = [];
    let elements = 0;
    res.blocks.forEach((b, i) => {
      if (b.kind === 'table' || b.kind === 'image') elements++;
      const segs = blockSegments(b, id, i, { tableCells: S.settings.tableCells !== false });
      if (!segs.length && b.kind !== 'table' && b.kind !== 'image') return;
      blocks.push({ ...b, docId: id, idx: blocks.length, segments: segs });
    });
    const allSegs = blocks.flatMap(b => b.segments);
    if (!allSegs.length) throw new Error('لم يُعثر على نص يمكن قراءته في هذا الملف');
    await db.putMany('blocks', blocks);

    const chars = allSegs.reduce((a, s) => a + s.text.length, 0);
    const searchText = normSearch(allSegs.map(s => s.text).join(' ').slice(0, 40000));
    const upd = {
      ...doc, status: 'ready', blocksCount: blocks.length, chars,
      seconds: totalSeconds(allSegs, S.settings.rate || 1),
      searchText, pages: res.pages || 1,
      notes: {
        elements,
        repaired: res.stats?.repairedItems || 0,
        scannedPages: res.stats?.scannedPages || 0,
        ocrConf: res.stats?.ocrConf || 0,
        ocrLines: res.stats?.lines || 0,
        tableCount: blocks.filter(b => b.kind === 'table').length,
        imageCount: blocks.filter(b => b.kind === 'image').length,
      },
    };
    await db.put('docs', upd);
    const i = S.docs.findIndex(d => d.id === id);
    if (i >= 0) S.docs[i] = upd;
    setP(100, 'جاهز');
    closeSheet();
    toast('تم الاستيراد — جاهز للاستماع');
    go(`#/reader/${id}`);
  } catch (err) {
    console.error(err);
    const upd = { ...doc, status: 'stopped', notes: { error: String(err.message || err) } };
    await db.put('docs', upd);
    const i = S.docs.findIndex(d => d.id === id);
    if (i >= 0) S.docs[i] = upd;
    closeSheet();
    sheet(h('div', {},
      h('h3', { text: 'تعذّر تحليل الملف' }),
      h('div', { class: 'sd', text: String(err.message || err) }),
      h('div', { class: 'note' }, ico('lock'), h('span', { text: 'الملف محفوظ في المكتبة بحالة «متوقف»، ويمكنك حذفه من هناك.' })),
      h('div', { class: 'btnrow' }, h('button', { class: 'btn primary', onclick: closeSheet, text: 'تمام' }))
    ));
    renderLibrary();
  }
}

// ---------------- حفظ الموضع ----------------
let saveT = null;
function scheduleSaveProgress() {
  clearTimeout(saveT);
  saveT = setTimeout(saveProgress, 900);
}
export async function saveProgress() {
  const d = S.doc;
  if (!d || !S.segs.length) return;
  const pct = S.segs.length > 1 ? S.curSeg / (S.segs.length - 1) : 1;
  const upd = { ...d, progress: { seg: S.curSeg, pct, updatedAt: Date.now() }, lastOpenedAt: Date.now() };
  S.doc = upd;
  const i = S.docs.findIndex(x => x.id === upd.id);
  if (i >= 0) S.docs[i] = upd;
  await db.put('docs', upd);
}

function togglePick(id) {
  if (picking.has(id)) picking.delete(id); else picking.add(id);
  renderLibrary();
}

async function deletePicked() {
  const ids = [...picking];
  if (!ids.length) { toast('لم تحدد أي مستند'); return; }
  const titles = S.docs.filter(d => ids.includes(d.id)).map(d => d.title);
  const names = titles.slice(0, 3).join('، ') + (titles.length > 3 ? ' وغيرها' : '');
  confirmSheet('حذف مستندات',
    `سيُحذف ${pluralAr(ids.length, DOC_FORMS)}: ${names}. يُحذف مع كل واحد الصوت المحفوظ وموضع الاستماع، ولا تتأثر بقية المستندات ولا الإعدادات ولا المفتاح. الملفات الأصلية على جهازك لن تتأثر.`,
    'احذف', async () => {
      for (const id of ids) {
        try { await clearDocCache(id); } catch (e) {}
        await db.deleteDoc(id);
      }
      S.docs = S.docs.filter(d => !ids.includes(d.id));
      picking.clear();
      selectMode = false;
      renderLibrary();
      toast('حُذف ' + pluralAr(ids.length, DOC_FORMS));
    });
}

export function deleteDoc(id) {
  const doc = S.docs.find(d => d.id === id);
  const title = doc ? doc.title : 'المستند';
  confirmSheet('حذف مستند', `سيُحذف «${title}» من المكتبة مع موضع الاستماع والصوت المحفوظ له. بقية المستندات والإعدادات والمفتاح لا تتأثر. الملف الأصلي على جهازك لن يتأثر.`, 'احذف', async () => {
    try { await clearDocCache(id); } catch (e) {}
    await db.deleteDoc(id);
    S.docs = S.docs.filter(d => d.id !== id);
    go('#/library');
    toast('حُذف «' + title + '»');
  });
}

// مدخل واحد للإقلاع فقط
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
else boot();
