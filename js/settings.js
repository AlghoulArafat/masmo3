// الإعدادات: الأصوات والقراءة والمظهر
import { S, saveSetting, applyTheme, APP_VERSION } from './state.js';
import { h, ico, toast, sheet, closeSheet, confirmSheet } from './ui.js';
import { listVoices, pickVoice, onVoicesReady, speakSample, arabicVoiceState, openTtsSettings } from './tts.js';
import { arNum, fmtDuration } from './textfix.js';
import { db } from './db.js';

const view = () => document.getElementById('view');
const tabbar = () => document.getElementById('tabbar');

export function renderSettings() {
  S.view = 'settings';
  document.querySelectorAll('.player').forEach(e => e.remove());
  const v = view();
  v.className = 'view';
  v.innerHTML = '';
  tabbar().hidden = false;
  const t = tabbar();
  t.innerHTML = '';
  const mk = (id, icon, label, on) => h('button', { class: on ? 'on' : '', onclick: () => (location.hash = '#/' + id) }, ico(icon), h('span', { text: label }));
  t.append(mk('library', 'book', 'المكتبة', false), mk('import', 'plus', 'استيراد', false), mk('settings', 'gear', 'الإعدادات', true));
  t.children[1].onclick = () => window.__openImport && window.__openImport();

  v.append(h('div', { class: 'hdr' },
    h('div', { class: 'avatar', text: 'م' }),
    h('div', { class: 'titles' },
      h('h1', { text: 'الإعدادات' }),
      h('div', { class: 'sub' }, h('span', { text: 'الأصوات والقراءة' })))
  ));

  // ---------- الصوت ----------
  v.append(h('div', { class: 'set-h', text: 'الصوت' }));
  if (arabicVoiceState() === 0) {
    v.append(h('div', { class: 'set-card', style: { padding: '12px 14px', border: '1px solid #E8B4A0' } },
      h('div', { class: 'rl', style: { color: '#A3402A' }, text: 'جهازك مفيهوش صوت عربي مثبّت' }),
      h('div', { class: 'rs', style: { marginTop: '4px' }, text: 'التطبيق بيقرا بالصوت المثبّت في النظام. نزّل صوت عربي (Google TTS أو أي محرّك فيه عربي) وبعدها اضغط «تحديث الأصوات».' }),
      h('button', { class: 'btn plain', style: { marginTop: '10px' }, onclick: () => { if (!openTtsSettings()) toast('افتح إعدادات النظام ثم اللغة والإدخال ثم تحويل النص إلى كلام'); } },
        ico('gear'), h('span', { text: 'افتح إعدادات الصوت في النظام' }))
    ));
  }
  const voices = S.voices.length ? S.voices : listVoices();
  const cur = S.settings.voice || (S.player.voice && S.player.voice.name) || '';
  const vcard = h('div', { class: 'set-card' });
  const DEF = { name: 'صوت النظام الافتراضي', lang: 'ar', local: true, ar: true, isDefault: true };
  const list = [DEF, ...voices.filter(v => v.name !== cur)];
  for (const vo of list.slice(0, 12)) {
    const on = cur ? vo.name === cur : !!vo.isDefault;
    vcard.append(h('div', { class: 'voice' + (on ? ' on' : ''), onclick: () => selectVoice(vo) },
      h('div', { class: 'radio' }),
      h('div', { class: 'vb' }, ico('speaker')),
      h('div', { class: 'vt' },
        h('div', { class: 'vn', text: vo.name }),
        h('div', { class: 'vd', text: vo.isDefault
          ? (arabicVoiceState() === 0 ? 'صوت النظام الحالي — مفيش عربي مثبّت' : 'الصوت العربي المثبّت على الجهاز · بدون تحميل')
          : `${vo.ar ? 'عربي' : vo.lang} · ${vo.local ? 'على الجهاز' : 'يحتاج تحميل'}` })),
      h('div', { class: 'vsz', text: vo.isDefault ? 'افتراضي' : vo.ar ? 'عربي' : vo.lang.split('-')[0] })
    ));
  }
  if (voices.length <= 1) {
    vcard.append(h('div', { class: 'row', style: { borderBottom: '0' } },
      h('div', { class: 'rs', text: 'المتصفح أو النظام مبيوفرش أصواتًا إضافية دلوقتي. لو ظهرت أصوات عربية في النظام هتلاقيها هنا بعد «تحديث الأصوات».' })));
  }
  v.append(vcard);
  v.append(h('div', { class: 'btnrow' },
    h('button', { class: 'btn plain', onclick: testVoice }, ico('volume'), h('span', { text: 'اختبر الصوت' })),
    h('button', { class: 'btn plain', onclick: refreshVoices }, ico('spark'), h('span', { text: 'تحديث الأصوات' }))
  ));

  // ---------- السرعة ----------
  const rate = S.player.rate || S.settings.rate || 1;
  v.append(h('div', { class: 'set-h', text: 'سرعة القراءة' }));
  const rateVal = h('b', { text: '×' + rate.toFixed(1).replace('.0', '') });
  const slider = h('input', {
    type: 'range', min: '0.5', max: '2', step: '0.1', value: String(rate),
    oninput: (e) => {
      const r = +e.target.value;
      rateVal.textContent = '×' + r.toFixed(1).replace('.0', '');
      S.player.setRate(r);
      saveSetting('rate', r);
    },
  });
  v.append(h('div', { class: 'set-card', style: { padding: '14px 16px 6px' } },
    h('div', { class: 'row', style: { borderBottom: '0', paddingBottom: '0' } },
      h('div', { class: 'rl', text: 'السرعة' }), rateVal),
    slider,
    h('div', { class: 'ticks' }, h('span', { text: '×0.5' }), h('span', { text: '×1.0' }), h('span', { text: '×1.5' }), h('span', { text: '×2.0' }))
  ));

  // ---------- مؤقت النوم ----------
  v.append(h('div', { class: 'set-h', text: 'مؤقت النوم' }));
  const presets = [0, 15, 30, 45];
  const scard = h('div', { class: 'set-card', style: { padding: '14px 14px 10px' } });
  const prow = h('div', { class: 'presets' });
  const curSleep = S.player.sleepAt ? Math.round((S.player.sleepAt - Date.now()) / 60000) : 0;
  for (const m of presets) {
    prow.append(h('button', {
      class: curSleep && Math.abs(curSleep - m) < 2 ? 'on' : '',
      text: m === 0 ? 'بدون' : `${arNum(m)} د`,
      onclick: () => {
        S.player.setSleep(m);
        saveSetting('sleepMin', m);
        renderSettings();
        toast(m ? `هيتوقف بعد ${arNum(m)} دقيقة` : 'اتلغى مؤقت النوم');
      },
    }));
  }
  scard.append(prow);
  v.append(scard);

  // ---------- القراءة ----------
  v.append(h('div', { class: 'set-h', text: 'القراءة' }));
  const c2 = h('div', { class: 'set-card' });
  const toggle = (key, title, sub) => {
    const on = !!S.settings[key];
    const sw = h('div', { class: 'switch' + (on ? ' on' : '') });
    const row = h('div', { class: 'row', onclick: () => {
      const now = !S.settings[key];
      saveSetting(key, now);
      sw.classList.toggle('on', now);
    } }, h('div', {}, h('div', { class: 'rl', text: title }), h('div', { class: 'rs', text: sub })), sw);
    c2.append(row);
  };
  toggle('descImages', 'وصف الصور والأشكال', 'يتقال وصف قصير قبل قراءة التعليق');
  toggle('tableCells', 'قراءة الجداول خلية خلية', 'مع اسم العمود قبل كل قيمة');
  toggle('tashkeel', 'تشكيل تلقائي قبل النطق', 'يقلل أخطاء النطق في الكلمات المتشابهة');
  toggle('skipRunning', 'تخطي الرؤوس والتذييلات المتكررة', 'أرقام الصفحات وشعارات الملفات');
  toggle('autoScroll', 'تحريك الشاشة مع القراءة', 'يتبع الجملة اللي بتتقرا');
  v.append(c2);

  // ---------- المظهر ----------
  v.append(h('div', { class: 'set-h', text: 'المظهر' }));
  const themes = [['light', 'فاتح'], ['dark', 'غامق'], ['auto', 'حسب النظام']];
  const tcard = h('div', { class: 'set-card', style: { padding: '14px 14px 10px' } },
    h('div', { class: 'presets' }, ...themes.map(([k, l]) => h('button', {
      class: S.settings.theme === k ? 'on' : '', text: l,
      onclick: async () => { await saveSetting('theme', k); applyTheme(); renderSettings(); },
    }))));
  v.append(tcard);

  // ---------- قريبًا ----------
  v.append(h('div', { class: 'set-h', text: 'قريبًا' }));
  const soon = h('div', { class: 'set-card soon' });
  for (const [t1, t2] of [
    ['وصف الصور بالذكاء الاصطناعي', 'موديل على الجهاز يوصف الصورة بالكلام، للأجهزة القوية فقط'],
    ['الترجمة', 'ترجمة فقرة أو مستند كامل مع القراءة'],
    ['خط اليد', 'قراءة الملاحظات المكتوبة بخط اليد'],
    ['المزامنة بين الأجهزة', 'نسخة احتياطية مشفّرة بين الموبايل والكمبيوتر'],
  ]) soon.append(h('div', { class: 'row' }, h('div', {}, h('div', { class: 'rl', text: t1 }), h('div', { class: 'rs', text: t2 })),
    h('span', { class: 'state stopped', text: 'قريبًا' })));
  v.append(soon);

  // ---------- عن التطبيق ----------
  v.append(h('div', { class: 'set-h', text: 'عن التطبيق' }));
  const info = h('div', { class: 'set-card' });
  info.append(h('div', { class: 'row' }, h('div', {}, h('div', { class: 'rl', text: 'مسموع' }), h('div', { class: 'rs', text: 'الإصدار ' + arNum(APP_VERSION) + ' — قارئ بالصوت يشتغل أوفلاين' }))));
  info.append(h('div', { class: 'row' }, h('div', {}, h('div', { class: 'rl', text: 'طُوّر بواسطة عرفات الغول' }), h('div', { class: 'rs', text: 'فكرة وتصميم ومتابعة' }))));
  const storeRow = h('div', { class: 'row' }, h('div', {}, h('div', { class: 'rl', text: 'المكتبة على الجهاز' }), h('div', { class: 'rs', id: 'store-size', text: '…' })));
  info.append(storeRow);
  info.append(h('div', { class: 'row', onclick: () => confirmSheet('مسح كل البيانات', 'هتتحذف كل المستندات ومواضع الاستماع من الجهاز. مش ممكن نرجّعها.', 'امسح', clearAll) },
    h('div', {}, h('div', { class: 'rl', text: 'مسح كل البيانات' }), h('div', { class: 'rs', text: 'حذف المكتبة بالكامل من الجهاز' })), ico('trash')));
  v.append(info);
  v.append(h('div', { class: 'note', style: { marginTop: '12px' } }, ico('lock'),
    h('span', { text: 'كل حاجة بتتحسب على جهازك: الاستخراج، والـOCR، والترتيب. مفيش أي ملف بيتبعت لأي سيرفر.' })));

  navigator.storage?.estimate?.().then(est => {
    const el = document.getElementById('store-size');
    if (el && est.usage) el.textContent = `${arNum(S.docs.length)} مستند، ${(est.usage / 1048576).toFixed(1)} ميجا`;
  }).catch(() => {});
}

function selectVoice(vo) {
  if (vo.isDefault) {
    saveSetting('voice', '');
    S.player.setVoice(pickVoice(null));
  } else {
    saveSetting('voice', vo.name);
    const v = pickVoice(vo.name);
    if (v) S.player.setVoice(v);
  }
  renderSettings();
  toast('اتغيّر الصوت');
}

function refreshVoices() {
  const before = S.voices.filter(v => v.ar).length;
  onVoicesReady((vs) => {
    S.voices = vs;
    const ar = vs.filter(v => v.ar);
    renderSettings();
    if (!ar.length) toast('مفيش أصوات عربية على الجهاز — لازم تنزّل صوت عربي من إعدادات النظام');
    else toast('اتلقى ' + arNum(ar.length) + ' صوت عربي' + (ar.length === before ? ' (نفس العدد السابق)' : ''));
  });
}

function testVoice() {
  const txt = 'اختبار لصوت القراءة في تطبيق مسموع. لو سمعت الجملة بوضوح، الصوت جاهز.';
  const engine = speakSample(txt, () => {});
  if (engine === 'none') { toast('تعذّر تشغيل الصوت على هذا الجهاز'); return; }
  toast(engine === 'native' ? 'بيتكلم بمحرّك الصوت على الجهاز…' : 'بيتكلم بمحرّك المتصفح…');
}

async function clearAll() {
  const docs = await db.all('docs');
  for (const d of docs) await db.deleteDoc(d.id);
  const blobs = await db.all('blobs');
  for (const b of blobs) await db.del('blobs', b.id);
  S.docs = [];
  location.hash = '#/library';
  toast('اتمسحت كل البيانات');
}
