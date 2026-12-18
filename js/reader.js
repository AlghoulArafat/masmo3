// شاشة القراءة + العناصر + صفحة المستند
import { db } from './db.js';
import { S, saveSetting } from './state.js';
import { h, ico, toast, sheet, closeSheet } from './ui.js';
import { fmtDuration, arNum, arDecimal, splitSentences, estimateSeconds, speakableNumbers, pluralAr, SEG_FORMS, ELEM_FORMS, ROW_FORMS, COL_FORMS } from './textfix.js';
import { forSpeech } from './speech.js';
import { splitForCloud, prepareManifest, estimateBytes, nextMissing, synthesize, cacheKeyOf, TTS_MODELS, diagReport, quotaState, pagesFromRequests, chunkMaxLearned, providerOf, voiceOf, MS_PREFETCH } from './ttscloud.js';
import { totalSeconds, listVoices, pickVoice } from './tts.js';
import { saveProgress, deleteDoc } from './app.js';

const view = () => document.getElementById('view');
const tabbar = () => document.getElementById('tabbar');
let wired = false;
let activeSpan = null;
let userScrollPause = false; // توقف مؤقت بلمس المستخدم، مستقل عن الإعداد
let pageNo = 1;

const _urls = new Map();
export async function imageUrl(imageId) {
  if (!imageId) return '';
  if (_urls.has(imageId)) return _urls.get(imageId);
  const rec = await db.get('blobs', imageId);
  if (!rec || !rec.blob) return '';
  const u = URL.createObjectURL(rec.blob);
  _urls.set(imageId, u);
  return u;
}

async function fillImage(img, imageId, fallbackSrc) {
  if (fallbackSrc) { img.src = fallbackSrc; return; }
  const u = await imageUrl(imageId);
  if (u) img.src = u; else img.remove();
}

// ---------------- تحميل المستند ----------------
async function loadDoc(id) {
  let doc = S.docs.find(d => d.id === id);
  if (!doc) doc = await db.get('docs', id);
  if (!doc) return null;
  const blocks = (await db.blocksOf(id)).sort((a, b) => a.idx - b.idx);
  const segs = [];
  blocks.forEach(b => (b.segments || []).forEach(s => { s.gi = segs.length; segs.push(s); }));
  S.doc = doc;
  S.blocks = blocks;
  S.segs = segs;
  doc.lastOpenedAt = Date.now();
  db.put('docs', doc);
  return doc;
}

// ---------------- الواجهة الرئيسية للقارئ ----------------
export async function renderReader(id, tab = 'page') {
  S.view = 'reader';
  const v = view();
  v.className = 'view reader';
  v.innerHTML = '<div class="empty"><p>جارٍ الفتح…</p></div>';
  const doc = await loadDoc(id);
  if (!doc) { toast('المستند غير موجود'); location.hash = '#/library'; return; }
  if (!S.segs.length) {
    v.innerHTML = '';
    v.append(h('div', { class: 'empty' }, h('div', { class: 'ei' }, ico('doc')), h('h3', { text: 'لا يوجد نص في هذا المستند' }), h('p', { text: 'تم تحليل الملف، لكن لا يوجد نص قابل للقراءة.' })));
    renderTabbar('library');
    return;
  }
  S.curSeg = Math.min(doc.progress?.seg || 0, S.segs.length - 1);
  pageNo = S.blocks[S.segs[S.curSeg]?.blockIdx]?.page || 1;
  S.player.load(S.segs, S.curSeg);

  v.innerHTML = '';
  v.append(
    h('div', { class: 'rdr-head' },
    h('div', { class: 'rdr-top' },
      h('button', { class: 'iconbtn ghost', onclick: () => { S.player.stop(); location.hash = '#/library'; }, 'aria-label': 'رجوع إلى المكتبة' }, ico('back')),
      h('div', { class: 'rt' },
        h('h2', { text: doc.title }),
        h('div', { class: 'sub', id: 'rdr-sub', text: subLine() })
      ),
      h('button', { class: 'iconbtn ghost', 'aria-label': 'اختيار الصوت', onclick: openVoiceSheet }, ico('speaker')),
      (typeof window !== 'undefined' && window.AndroidTTS && typeof window.AndroidTTS.cloudTts === 'function')
        ? h('button', { class: 'iconbtn ghost', 'aria-label': 'تحضير الصوت دون اتصال', onclick: () => prefetchDoc() }, ico('download'))
        : null
    ),
    h('div', { class: 'pbar' }, h('i', { id: 'rdr-bar', style: { width: pctOf(S.curSeg) + '%' } }))
    ),
    h('div', { id: 'rdr-body' })
  );

  const body = document.getElementById('rdr-body');
  if (tab === 'elements') renderElements(body);
  else if (tab === 'page') renderPage(body);
  else renderContent(body);

  renderReaderTabs(tab);
  renderPlayerBar();
  wireOnce();
  setTimeout(() => scrollToSeg(S.curSeg, false), 30);
}

// تحضير الصوت السحابي للمستند كاملًا مع الاستكمال بعد الانقطاع
let prefetching = false;
export async function prefetchDoc() {
  if (prefetching) { toast('التحضير قيد التنفيذ بالفعل'); return; }
  const doc = S.doc;
  if (!doc) return;
  if (!S.settings.cloudOn) { toast('شغّل الصوت السحابي أولًا من الإعدادات'); return; }
  const text = forSpeech(S.segs.map(x => x.text).join(' '));
  const chunks = splitForCloud(text, providerOf(S.settings) === 'microsoft' ? MS_PREFETCH : await chunkMaxLearned());
  const totalChars = chunks.reduce((a, c) => a + c.length, 0);
  const sizeMb = (estimateBytes(totalChars) / 1048576).toFixed(1);
  let quotaNote = '';
  if (providerOf(S.settings) === 'microsoft') {
    quotaNote = 'صوت مايكروسوفت بلا حصة ولا مفتاح. يحتاج اتصالًا بالإنترنت وقت التحضير.';
  } else try {
    const q = await quotaState();
    const cm = await chunkMaxLearned();
    const pages = pagesFromRequests(q.totalLeft, cm);
    quotaNote = q.totalLeft <= 0
      ? 'حصة الصوت السحابي خلصت النهاردة. ترجع ١٠ صباحًا بتوقيت القاهرة، أو اقرأ بصوت الجهاز.'
      : 'الحصة المتبقية النهاردة: ' + arNum(q.totalLeft) + ' طلب، وتكفي حوالي ' + arNum(pages) + ' صفحة بمقاطع ' + arNum(cm) + ' حرف.';
  } catch (e) { quotaNote = ''; }
  const go = await new Promise(res => confirmSheet(
    'تحضير الصوت',
    quotaNote,
    `سيتم تحويل ${pluralAr(chunks.length, SEG_FORMS)}، والحجم المتوقع نحو ${arNum(sizeMb)} ميجابايت. يمكنك الإلغاء في أي وقت، ويُستكمل من آخر مقطع عند العودة.`,
    'ابدأ', () => res(true)));
  if (!go) return;
  prefetching = true;
  const manifest = await prepareManifest(doc.id, text);
  let i = nextMissing(manifest, manifest.total);
  let cancelled = false;
  toast(`جارٍ التحضير ${arNum(i)} من ${arNum(manifest.total)}`);
  try {
    for (; i < manifest.total; i++) {
      if (cancelled) break;
      const part = manifest.parts[i];
      if (part.done) continue;
      let ok = false;
      for (let attempt = 0; attempt < 3 && !ok; attempt++) {
        try {
          const res = await synthesize(part.text, {
            provider: providerOf(S.settings),
            key: S.settings.cloudKey,
            region: S.settings.cloudRegion,
            voice: voiceOf(S.settings),
            rate: S.player.rate || S.settings.rate || 1,
            blobId: 'd' + doc.id + '-' + i,
            tashkeel: providerOf(S.settings) === 'gemini',
            cacheKey: cacheKeyOf(doc.id, 0, i, voiceOf(S.settings), providerOf(S.settings) === 'microsoft' ? 'edge' : TTS_MODELS[0], providerOf(S.settings) === 'gemini', S.player.rate || S.settings.rate || 1),
          });
          part.done = true;
          part.fileName = res.fileName;
          await db.put('meta', manifest);
          ok = true;
        } catch (err) {
          if (err.message === 'rate_limited') {
            const wait = Math.max(err.retryAfter ? err.retryAfter * 1000 : 0, [2000, 6000, 18000][attempt]);
            toast('الخدمة مشغولة الآن، تُعاد المحاولة بعد قليل');
            await new Promise(r => setTimeout(r, wait));
            continue;
          }
          await new Promise(r => setTimeout(r, [2000, 6000, 18000][attempt]));
        }
      }
      if (!ok && !cancelled) { toast('تعذّر تحضير مقطع. سيُستكمل لاحقًا من نفس الموضع.'); break; }
    }
  } finally {
    prefetching = false;
    if (!cancelled && i >= manifest.total) toast('تم تحضير الصوت كاملًا لهذا المستند');
  }
}

function pctOf(gi) { return (gi / Math.max(1, S.segs.length - 1)) * 100; }

function subLine() {
  const seg = S.segs[S.curSeg];
  const blk = seg ? S.blocks[seg.blockIdx] : null;
  const p = blk?.page || 1;
  const pages = S.doc.pages || 1;
  const pct = Math.round(pctOf(S.curSeg));
  return `صفحة ${arNum(p)} من ${arNum(pages)} · تقدّم القراءة ${arNum(pct)}٪`;
}

function renderReaderTabs(active) {
  const t = tabbar();
  t.innerHTML = '';
  const mk = (id, icon, label) => h('button', {
    class: active === id ? 'on' : '',
    onclick: () => { location.hash = `#/reader/${S.doc.id}?tab=${id}`; },
  }, ico(icon), h('span', { text: label }));
  t.append(mk('content', 'list', 'المحتوى'), mk('elements', 'image', 'العناصر'), mk('page', 'doc', 'الصفحة'));
  t.hidden = false;
}

// ---------------- المحتوى ----------------
function renderContent(root) {
  root.innerHTML = '';
  const paper = h('div', { class: 'paper' });
  const segToBlock = new Map();
  S.segs.forEach(s => { if (!segToBlock.has(s.blockIdx)) segToBlock.set(s.blockIdx, s.gi); });

  let lastPage = null;
  for (const b of S.blocks) {
    if (b.page && lastPage !== b.page) {
      lastPage = b.page;
      paper.append(h('div', { class: 'plabel', text: `صفحة ${arNum(b.page)}` }));
    }
    paper.append(blockEl(b));
  }
  root.append(paper);
}

function blockEl(b) {
  const segs = b.segments || [];
  if (b.kind === 'heading') {
    return h('div', { dataset: { block: b.idx } },
      h('h3', {}, ...segs.map(s => segSpan(s))));
  }
  if (b.kind === 'table') {
    return tableEl(b);
  }
  if (b.kind === 'image') {
    return imageEl(b);
  }
  if (b.kind === 'listitem') {
    return h('p', { class: 'para', style: { paddingInlineStart: '14px' } },
      h('span', { text: '• ' }), ...segs.map(s => segSpan(s)));
  }
  return h('p', { class: 'para', dataset: { block: b.idx } }, ...segs.map(s => segSpan(s)));
}

function segSpan(s) {
  return h('span', { class: 'seg', dataset: { seg: s.gi }, onclick: () => jumpTo(s.gi) }, s.text + ' ');
}

function tableEl(b) {
  const t = b.table || { header: null, rows: [], cols: 0 };
  const segOf = (r, c) => (b.segments || []).find(s => s.kind === 'cell' && s.r === r && s.c === c);
  const wrap = h('div', {});
  if (b.caption) wrap.append(h('div', { class: 'tblcap' }, ico('table'), h('span', { text: b.caption })));
  const tbl = h('table', { class: 'rtbl' });
  if (t.header) {
    const tr = h('tr', {});
    for (const cell of t.header) tr.append(h('th', { text: cell }));
    tbl.append(h('thead', {}, tr));
  }
  const tb = h('tbody', {});
  t.rows.forEach((row, r) => {
    const tr = h('tr', {});
    row.forEach((cell, c) => {
      const s = segOf(r, c);
      tr.append(h('td', { dataset: s ? { seg: s.gi } : {}, onclick: s ? () => jumpTo(s.gi) : null, text: cell }));
    });
    tb.append(tr);
  });
  tbl.append(tb);
  wrap.append(h('div', { class: 'tbl-wrap' }, tbl));
  wrap.append(h('div', { class: 'tblhint' }, h('span', {
    text: `بيتقرا صف صف، وكل خلية باسم عمودها${t.header ? ': «' + (t.header[1] || t.header[0] || '') + '» قبل القيمة' : ''}`,
  })));
  return wrap;
}

function imageEl(b) {
  const wrap = h('div', { class: 'fig', onclick: () => openElement(b.idx) });
  if (b.imageId) {
    const img = h('img', { alt: '' });
    fillImage(img, b.imageId, b.src);
    wrap.append(img);
  } else if (b.src) {
    wrap.append(h('img', { src: b.src, alt: '' }));
  } else {
    wrap.append(h('div', { class: 'fi' }, ico('image')));
  }
  wrap.append(h('div', { class: 'ft', text: b.desc || 'صورة في المستند' }));
  wrap.append(h('div', { class: 'fd', text: b.ocrText ? 'فيها نص مقروء — اضغط للتفاصيل' : 'وصف العنصر' }));
  return wrap;
}

// ---------------- العناصر ----------------
function elementBlocks() {
  return S.blocks.filter(b => b.kind === 'table' || b.kind === 'image');
}

function renderElements(root) {
  root.innerHTML = '';
  const els = elementBlocks();
  if (!els.length) {
    root.append(h('div', { class: 'empty' }, h('div', { class: 'ei' }, ico('image')),
      h('h3', { text: 'لا توجد عناصر' }),
      h('p', { text: 'هذا المستند نصّي بالكامل، ولا يحتوي على صور أو جداول.' })));
    return;
  }
  root.append(h('div', { class: 'sect' }, h('h2', { text: 'العناصر' }),
    h('span', { class: 'sort', text: pluralAr(els.length, ELEM_FORMS) })));
  els.forEach((b, i) => {
    const isTable = b.kind === 'table';
    const title = isTable
      ? `جدول ${pluralAr(b.table?.rows?.length || 0, ROW_FORMS)}، ${pluralAr(b.table?.cols || 0, COL_FORMS)}`
      : (b.imgType || 'صورة في المستند');
    const desc = isTable
      ? (b.table?.header ? b.table.header.join(' | ') : (b.table?.rows?.[0] || []).join(' | '))
      : (b.desc || '');
    root.append(h('div', { class: 'elcard', onclick: () => openElement(b.idx) },
      h('div', { class: 'ic' }, ico(isTable ? 'table' : 'image')),
      h('div', { style: { flex: '1', minWidth: '0' } },
        h('div', { class: 't', text: title }),
        h('div', { class: 'd', text: desc })),
      h('div', { class: 'arr' }, ico('arrow'))
    ));
  });
}

function openElement(blockIdx) {
  location.hash = `#/element/${S.doc.id}/${blockIdx}`;
}

// ---------------- صفحة المستند ----------------
function renderPage(root) {
  root.innerHTML = '';
  const pages = S.doc.pages || 1;
  const paper = h('div', { class: 'paper' });
  paper.append(h('div', { class: 'sect' },
    h('h2', { text: `صفحة ${arNum(pageNo)}` }),
    h('span', { class: 'sort', text: `من ${arNum(pages)}` })));
  const bs = S.blocks.filter(b => (b.page || 1) === pageNo);
  if (!bs.length) paper.append(h('p', { class: 'para', text: 'هذه الصفحة فارغة، أو انتقل محتواها إلى صفحة أخرى.' }));
  for (const b of bs) paper.append(blockEl(b));
  root.append(paper);
  root.append(h('div', { class: 'btnrow' },
    h('button', { class: 'btn plain', onclick: () => { pageNo = Math.max(1, pageNo - 1); renderReader(S.doc.id, 'page'); }, text: 'الصفحة السابقة' }),
    h('button', { class: 'btn plain', onclick: () => { pageNo = Math.min(pages, pageNo + 1); renderReader(S.doc.id, 'page'); }, text: 'الصفحة التالية' })
  ));
}

// ---------------- شريط المشغّل ----------------
// اللافتة تعكس المحرّك الشغّال فعلًا، لا الصوت المختار فقط
function engineLabel() {
  const p = S.player;
  const st = (p && p.engineState) ? p.engineState() : { kind: 'device' };
  if (st.kind === 'cloud') {
    if (st.pending && st.late) return 'الصوت السحابي — جارٍ التحضير';
    return st.pending ? 'جارٍ تحضير الصوت…' : st.label;
  }
  const dev = 'صوت الجهاز، عربي';
  if (st.reason === 'noconsent') return dev + ' — الصوت السحابي يحتاج تفعيلًا من الإعدادات';
  if (st.reason === 'nokey') return dev + ' — الصوت السحابي غير مُسجَّل';
  if (st.reason === 'busy') return dev + ' — الخدمة مشغولة مؤقتًا';
  if (st.reason === 'deviceMode') return dev + ' — اخترت صوت الجهاز';
  if (st.reason === 'error') return 'متوقف — تعذّر الصوت السحابي';
  return dev;
}

// تفاصيل التشخيص في شيت
async function showCloudDetails() {
  let txt = '';
  try { txt = await diagReport(S.settings); } catch (e) { txt = 'تعذّر تكوين التقرير.'; }
  sheet(h('div', {},
    h('h3', { text: 'تفاصيل الصوت السحابي' }),
    h('pre', { class: 'diag-pre', text: txt }),
    h('div', { class: 'btnrow' }, h('button', { class: 'btn plain', onclick: closeSheet, text: 'إغلاق' }))
  ));
}

// كارت فشل الصوت السحابي: القرار للمستخدم، بلا تحويل صامت
function cloudFailCard(err) {
  const busyLeft = err.kind === 'busy' && err.retryAt ? Math.max(0, Math.round((err.retryAt - Date.now()) / 1000)) : 0;
  return h('div', { class: 'cloudfail', id: 'cloud-fail' },
    h('div', { class: 'cf-t', text: 'تعذّر تشغيل الصوت السحابي' }),
    h('div', { class: 'cf-d', text: err.detail || 'لم يصل الصوت من الخدمة.' }),
    busyLeft ? h('div', { class: 'cf-s', id: 'cf-count', text: 'إعادة المحاولة تلقائيًا بعد ' + arNum(busyLeft) + ' ثانية' }) : null,
    h('div', { class: 'btnrow' },
      h('button', { class: 'btn primary', id: 'cf-retry', onclick: () => S.player.retryCloud(), text: 'أعد المحاولة' }),
      h('button', { class: 'btn plain', id: 'cf-device', onclick: () => S.player.useDeviceVoice(), text: 'اقرأ بصوت الجهاز' })
    ),
    h('button', { class: 'cf-more', onclick: showCloudDetails, text: 'التفاصيل' })
  );
}

// سطر البطء عند ١٥ ثانية، مع زر اختيار صوت الجهاز
function cloudLateRow(waited) {
  return h('div', { class: 'cloudlate', id: 'cloud-late' },
    h('span', { id: 'cl-t', text: 'الصوت السحابي يتأخر… (' + arNum(Math.max(1, waited || Math.round((S.player._lateMs || 15000) / 1000))) + ' ثانية)' }),
    h('button', { class: 'btn plain small', id: 'cl-device', onclick: () => S.player.useDeviceVoice(), text: 'اقرأ بصوت الجهاز' })
  );
}

function renderPlayerBar() {
  document.querySelectorAll('.player').forEach(e => e.remove());
  const p = S.player;
  const v = engineLabel();
  const rateTxt = rateLabel(p.rate);
  const bar = h('div', { class: 'player' + (p.playing ? '' : ' paused') },
    h('div', { class: 'ptop' },
      h('div', { class: 'who' },
        h('div', { class: 'spk' }, ico('volume')),
        h('span', { id: 'eng-line', text: v })
      ),
      h('div', { id: 'sleep-left', text: sleepLabel() })
    ),
    p.cloudError && p.cloudError() ? cloudFailCard(p.cloudError()) : null,
    p.cloudLate && p.cloudLate() ? cloudLateRow(Math.round((Date.now() - p._cloudTryStart) / 1000)) : null,
    (p._deviceMode && p.cloudConfigured && p.cloudConfigured()) ? h('button', { class: 'backcloud', id: 'back-cloud', onclick: () => S.player.backToCloud(), text: 'عُد إلى الصوت السحابي' }) : null,
    h('div', { class: 'pbar' }, h('i', { id: 'seg-bar', style: { width: pctOf(S.curSeg) + '%' } })),
    h('div', { class: 'pctrl' },
      h('button', { class: 'spd', id: 'rate-btn', text: rateTxt, onclick: cycleRate }),
      h('button', { class: 'sk', onclick: () => S.player.prev(), 'aria-label': 'المقطع السابق' }, ico('prev')),
      h('button', { class: 'pp', id: 'pp-btn', onclick: () => togglePlay(), 'aria-label': 'تشغيل القراءة' }, ico('pause')),
      h('button', { class: 'sk', onclick: () => S.player.next(), 'aria-label': 'المقطع التالي' }, ico('next')),
      h('button', { class: 'sk', onclick: jumpNextHeading, 'aria-label': 'تخطي إلى العنوان التالي' }, ico('skip'))
    )
  );
  document.getElementById('app').append(bar);
  updatePlayIcon();
}

export function rateLabel(r) {
  const s = arDecimal(r, 1);
  return '×' + String(s).replace('.', '٫').replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[+d]);
}

function sleepLabel() {
  const left = S.player.sleepAt ? Math.round((S.player.sleepAt - Date.now()) / 1000) : 0;
  if (!left) return 'مؤقت النوم';
  return `باقي ${fmtDuration(left)}`;
}

function updatePlayIcon() {
  const btn = document.getElementById('pp-btn');
  if (!btn) return;
  btn.innerHTML = '';
  btn.append(ico(S.player.playing ? 'pause' : 'play'));
  btn.setAttribute('aria-label', S.player.playing ? 'إيقاف القراءة مؤقتًا' : 'تشغيل القراءة');
}

// اختيار سريع للصوت من داخل القراءة، ويسري على القراءة الجارية
function openVoiceSheet() {
  const bridge = typeof window !== 'undefined' ? window.AndroidTTS : null;
  const hasGemini = !!(bridge && typeof bridge.cloudTts === 'function');
  const hasMs = !!(bridge && typeof bridge.edgeTts === 'function');
  const hasKey = !!(S.settings.cloudKey || '').trim();
  const consented = !!S.settings.cloudConsent;
  const cloudOn = !!S.settings.cloudOn;
  const provider = providerOf(S.settings);
  const voice = voiceOf(S.settings);
  const pick = async (kind, v) => {
    if (kind === 'device') {
      await saveSetting('cloudOn', false);
    } else {
      await saveSetting('cloudProvider', kind);
      await saveSetting('cloudVoice', v);
      await saveSetting('cloudOn', true);
    }
    closeSheet();
    S.player._cloudFailed = false;
    S.player._cloudBusyUntil = 0;
    S.player._deviceMode = false;
    S.player._restartChunk();
    renderPlayerBar();
    toast(kind === 'device' ? 'الصوت: صوت الجهاز'
      : kind === 'microsoft' ? 'الصوت: مايكروسوفت — حامد'
      : (v === 'Alnilam' ? 'الصوت: Gemini — رجالي' : 'الصوت: Gemini — نسائي'));
  };
  const opt = (label, sub, on, enabled, act) => h('button', {
    class: 'voice' + (on ? ' on' : ''), role: 'radio', 'aria-checked': String(on),
    style: { width: '100%', opacity: enabled ? '1' : '0.55' },
    onclick: () => { if (enabled) act(); },
  },
  h('div', { class: 'radio' }),
  h('div', { class: 'vb' }, ico('speaker')),
  h('div', { class: 'vt' }, h('div', { class: 'vn', text: label }), h('div', { class: 'vd', text: sub })));
  const geminiSub = hasGemini ? (hasKey ? (consented ? 'Gemini' : 'يحتاج تفعيلًا من الإعدادات') : 'يحتاج مفتاحًا من الإعدادات') : 'في نسخة الأندرويد فقط';
  const sheetEl = h('div', {},
    h('h3', { text: 'صوت القراءة' }),
    opt('صوت الجهاز', 'يعمل دون اتصال', !cloudOn, true, () => pick('device')),
    opt('مايكروسوفت — حامد', hasMs ? 'فصحى سعودية، يحتاج إنترنت' : 'في نسخة الأندرويد فقط', cloudOn && provider === 'microsoft' && voice === 'ar-SA-HamedNeural', hasMs, () => pick('microsoft', 'ar-SA-HamedNeural')),
    opt('Gemini — نسائي', geminiSub, cloudOn && provider === 'gemini' && voice !== 'Alnilam', hasGemini && hasKey && consented, () => pick('gemini', 'Kore')),
    opt('Gemini — رجالي', geminiSub, cloudOn && provider === 'gemini' && voice === 'Alnilam', hasGemini && hasKey && consented, () => pick('gemini', 'Alnilam')),
    h('div', { class: 'btnrow' }, h('button', { class: 'btn plain', onclick: closeSheet, text: 'إغلاق' })));
  sheet(sheetEl);
}

function togglePlay() {
  if (!S.player.playing) S.player.play();
  else S.player.pause();
  updatePlayIcon();
}

function cycleRate() {
  const order = [1, 1.2, 1.5, 0.8, 2];
  const i = order.indexOf(+S.player.rate.toFixed(1));
  const r = order[(i + 1) % order.length];
  S.player.setRate(r);
  saveSetting('rate', r);
  const b = document.getElementById('rate-btn');
  if (b) b.textContent = rateLabel(r);
}

function jumpTo(gi) {
  S.player.seek(gi, S.player.playing);
  setActive(gi, true);
}

function jumpNextHeading() {
  for (let i = S.curSeg + 1; i < S.segs.length; i++) {
    if (S.segs[i].kind === 'heading') { jumpTo(i); return; }
  }
  toast('لا يوجد عنوان بعد هذا الموضع');
}

// ---------------- الإبراز ----------------
export function setActive(gi, scroll = true) {
  if (activeSpan) { activeSpan.classList.remove('active'); }
  const span = document.querySelector(`[data-seg="${gi}"]`);
  if (span) {
    span.classList.add('active');
    activeSpan = span;
    if (scroll && S.settings.autoScroll !== false && !userScrollPause) scrollToSeg(gi, true);
  }
  const bar = document.getElementById('seg-bar');
  if (bar) bar.style.width = pctOf(gi) + '%';
  const rbar = document.getElementById('rdr-bar');
  if (rbar) rbar.style.width = pctOf(gi) + '%';
  const sub = document.getElementById('rdr-sub');
  if (sub) sub.textContent = subLine();
  const sl = document.getElementById('sleep-left');
  if (sl) sl.textContent = sleepLabel();
}

function scrollToSeg(gi, smooth) {
  const span = document.querySelector(`[data-seg="${gi}"]`);
  if (!span) return;
  const rect = span.getBoundingClientRect();
  const top = window.scrollY + rect.top - window.innerHeight * 0.42;
  window.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
}

// ---------------- أحداث المشغّل ----------------
function wireOnce() {
  if (wired) return;
  wired = true;
  window.addEventListener('seg', (e) => setActive(e.detail, true));
  window.addEventListener('playstate', () => updatePlayIcon());
  window.addEventListener('playend', () => updatePlayIcon());
  window.addEventListener('playsleep', () => { updatePlayIcon(); toast('توقف الصوت حسب مؤقت النوم'); });
  window.addEventListener('sleeptick', () => {
    const sl = document.getElementById('sleep-left');
    if (sl) sl.textContent = sleepLabel();
  });
  window.addEventListener('voices', () => {
    const sl = document.getElementById('eng-line');
    if (sl) sl.textContent = engineLabel();
  });
  window.addEventListener('engine', () => {
    const sl = document.getElementById('eng-line');
    if (sl) sl.textContent = engineLabel();
  });
  window.addEventListener('cloudfail', () => { renderPlayerBar(); });
  window.addEventListener('cloudlate', (e) => {
    const t = document.getElementById('cl-t');
    if (t) t.textContent = 'الصوت السحابي يتأخر… (' + arNum(e.detail || 15) + ' ثانية)';
    else renderPlayerBar();
    const c = document.getElementById('cf-count');
    if (c) {
      const err = S.player.cloudError && S.player.cloudError();
      if (err && err.retryAt) {
        const left = Math.max(0, Math.round((err.retryAt - Date.now()) / 1000));
        c.textContent = 'إعادة المحاولة تلقائيًا بعد ' + arNum(left) + ' ثانية';
      }
    }
  });
  let userScrollT = null;
  const pauseFollow = () => { userScrollPause = true; clearTimeout(userScrollT); userScrollT = setTimeout(() => (userScrollPause = false), 6000); };
  window.addEventListener('touchstart', pauseFollow, { passive: true });
  window.addEventListener('wheel', pauseFollow, { passive: true });
}

// ---------------- شاشة العنصر ----------------
export async function renderElement(docId, blockIdx) {
  S.view = 'element';
  const v = view();
  v.className = 'view no-tab';
  if (S.doc?.id !== docId) await loadDoc(docId);
  const b = S.blocks.find(x => x.idx === blockIdx);
  if (!b) { toast('العنصر غير موجود'); location.hash = `#/reader/${docId}?tab=elements`; return; }
  const isTable = b.kind === 'table';
  const elNo = elementBlocks().findIndex(x => x.idx === blockIdx) + 1;
  const totalEl = elementBlocks().length;
  v.innerHTML = '';

  const head = h('div', { class: 'rdr-top' },
    h('button', { class: 'iconbtn ghost', onclick: () => (location.hash = `#/reader/${docId}?tab=elements`), 'aria-label': 'رجوع إلى العناصر' }, ico('back')),
    h('div', { class: 'rt' },
      h('h2', { text: isTable ? 'الجدول' : 'وصف العنصر' }),
      h('div', { class: 'sub', text: `صفحة ${arNum(b.page || 1)}، العنصر ${arNum(elNo)} من ${arNum(totalEl)}` })
    ),
    h('button', { class: 'iconbtn ghost', onclick: () => readElement(b), 'aria-label': 'قراءة وصف العنصر' }, ico('volume'))
  );
  v.append(head);

  const card = h('div', { class: 'card' });
  if (isTable) {
    card.append(h('div', { class: 'chipstate' }, ico('check'), h('span', { text: 'تم على الجهاز' })));
    card.append(h('h3', { text: `جدول ${pluralAr(b.table?.rows?.length || 0, ROW_FORMS)} و${pluralAr(b.table?.cols || 0, COL_FORMS)}` }));
    card.append(tableEl(b));
  } else {
    if (b.imageId || b.src) {
      const img = h('img', { alt: '', style: { width: '100%', borderRadius: '12px', marginBottom: '10px' } });
      fillImage(img, b.imageId, b.src);
      card.append(img);
    }
    card.append(h('div', { class: 'chipstate' }, ico('check'), h('span', { text: 'تم على الجهاز' })));
    card.append(h('h3', { text: b.imgType || 'صورة في المستند' }));
    card.append(h('div', { class: 'desc', text: b.desc || 'صورة داخل المستند.' }));
    if (b.ocrText) {
      card.append(h('div', { class: 'ocrline', text: 'النص المستخرج من الصورة: ' + b.ocrText.slice(0, 400) }));
    }
  }
  v.append(card);

  v.append(h('div', { class: 'btnrow' },
    h('button', { class: 'btn primary', onclick: () => readElement(b) }, ico('play'), h('span', { text: 'اقرأ الوصف' })),
    h('button', {
      class: 'btn plain', onclick: () => copyElement(b),
    }, ico('copy'), h('span', { text: isTable ? 'انسخ الجدول' : 'النص داخل الصورة' }))
  ));

  if (!isTable && b.ocrText) {
    v.append(h('div', { class: 'card' }, h('div', { class: 'desc', text: b.ocrText })));
  }

  v.append(h('div', { class: 'note' }, ico('lock'),
    h('span', { text: 'يُحفظ الوصف والنص المستخرج مع الملف، فيعودان كما هما دون إنترنت وفي أي وقت، دون إعادة معالجة.' })));

  v.append(h('div', { class: 'btnrow', style: { marginTop: '14px' } },
    h('button', { class: 'btn plain', onclick: () => { location.hash = `#/reader/${docId}?tab=content`; } }, ico('list'), h('span', { text: 'الرجوع للمحتوى' })),
    h('button', { class: 'btn plain', onclick: () => copyElement(b) }, ico('copy'), h('span', { text: isTable ? 'نسخ' : 'نسخ النص' }))
  ));
  document.querySelectorAll('.player').forEach(e => e.remove());
  tabbar().hidden = true;
}

function elementText(b) {
  if (b.kind === 'table') {
    const t = b.table || { header: null, rows: [], cols: 0 };
    const lines = [];
    if (t.header) lines.push(t.header.join(' | '));
    for (const r of t.rows) lines.push(r.join(' | '));
    return lines.join('\n');
  }
  return [b.desc, b.ocrText].filter(Boolean).join('\n\n');
}

function readElement(b) {
  const txt = b.kind === 'table'
    ? (b.segments || []).map(s => s.text).join('. ')
    : [b.desc, b.ocrText].filter(Boolean).join('. ');
  const segs = splitSentences(txt).map((t, i) => ({ text: t, kind: 'element', gi: i }));
  const savedSegs = S.segs, savedCur = S.curSeg, savedDoc = S.doc;
  S.segs = segs; S.curSeg = 0;
  S.player.load(segs, 0);
  S.player.play();
  toast('جارٍ قراءة العنصر…');
  const restore = () => {
    S.segs = savedSegs; S.curSeg = savedCur; S.doc = savedDoc;
    window.removeEventListener('playend', restore);
  };
  window.addEventListener('playend', restore);
}

async function copyElement(b) {
  try {
    await navigator.clipboard.writeText(elementText(b));
    toast('تم النسخ');
  } catch (e) { toast('تعذّر النسخ من المتصفح'); }
}

// شاشة تفاصيل المستند (من زر المزيد)
export function docInfoSheet() {
  const d = S.doc;
  const rows = [
    ['النوع', d.type === 'pdf' ? 'PDF' : d.type === 'docx' ? 'Word' : 'صورة'],
    ['الصفحات', arNum(d.pages || 1)],
    ['المقاطع', arNum(d.blocksCount || 0)],
    ['مدة الاستماع التقديرية', fmtDuration(d.seconds || 0)],
    ['جداول', arNum(d.notes?.tableCount || 0)],
    ['صور وعناصر', arNum(d.notes?.imageCount || 0)],
  ];
  if (d.notes?.repaired) rows.push(['مقاطع نص اتصلحت', arNum(d.notes.repaired)]);
  if (d.notes?.scannedPages) rows.push(['صفحات ممسوحة (OCR)', arNum(d.notes.scannedPages)]);
  sheet(h('div', {},
    h('h3', { text: d.title }),
    h('div', { class: 'sd', text: 'تفاصيل التحليل — كلها محسوبة على الجهاز' }),
    ...rows.map(([k, v]) => h('div', { class: 'kv' }, h('span', { text: k }), h('b', { text: v }))),
    h('div', { class: 'btnrow', style: { marginTop: '14px' } },
      h('button', { class: 'btn plain', onclick: () => { closeSheet(); deleteDoc(d.id); } }, ico('trash'), h('span', { text: 'حذف المستند' })),
      h('button', { class: 'btn primary', onclick: closeSheet, text: 'تمام' })
    )
  ));
}
