// الإعدادات: الأصوات والقراءة والمظهر
import { S, saveSetting, applyTheme, APP_VERSION } from './state.js';
import { h, ico, toast, sheet, closeSheet, confirmSheet } from './ui.js';
import { listVoices, pickVoice, onVoicesReady, speakSample, arabicVoiceState, openTtsSettings, engineInfo, engineLabel } from './tts.js';
import { arNum, arDecimal, fmtSize, fmtDuration, pluralAr, SEG_FORMS, DOC_FORMS, MIN_FORMS, CHAR_FORMS, VOICE_FORMS } from './textfix.js';
import { usageState, CLOUD_VOICES, testKey, maskKey, lastAttemptStored, diagReport, cacheStats, clearCache } from './ttscloud.js';
import { db } from './db.js';

let cloudOpen = false;
let wantConsent = false;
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
    const info = engineInfo();
    const label = engineLabel(info.pkg);
    const card = h('div', { class: 'set-card', style: { padding: '12px 14px', border: '1px solid #E8B4A0' } },
      h('div', { class: 'rl', style: { color: '#A3402A' }, text: 'لا يوجد صوت عربي مثبّت على هذا الجهاز' }));
    if (label) card.append(h('div', { class: 'rs', style: { marginTop: '4px' }, text: 'المحرّك الحالي: ' + label }));
    card.append(h('div', { class: 'rs', style: { marginTop: '6px' }, text: 'بعض المحرّكات لا توفّر صوتًا عربيًا في قائمتها أصلًا. الحل هنا هو تغيير المحرّك نفسه.' }));
    card.append(h('div', { class: 'rs', style: { marginTop: '6px', fontWeight: '700' }, text: 'الخطوات: الإعدادات ← الإدارة العامة ← تحويل النص إلى كلام ← المحرك المفضل ← Google، ثم من إعدادات محرك Google: تنزيل بيانات الصوت ← العربية.' }));
    card.append(h('button', { class: 'btn plain', style: { marginTop: '10px' }, onclick: () => { if (!openTtsSettings()) toast('افتح الإعدادات ثم الإدارة العامة ثم تحويل النص إلى كلام'); } },
      ico('gear'), h('span', { text: 'افتح إعدادات الصوت في النظام' })));
    v.append(card);
  }

  const cur = S.settings.voice || (S.player.voice && S.player.voice.name) || '';
  const voices = S.voices.length ? S.voices : listVoices();

  // صوت الجهاز: سطر واحد، والتفاصيل في قسم متقدم
  v.append(h('div', { class: 'set-card' },
    h('div', { class: 'row', style: { borderBottom: '0' } },
      h('div', {}, h('div', { class: 'rl', text: 'صوت الجهاز' }),
        h('div', { class: 'rs', text: 'الصوت العربي المثبّت في النظام. يعمل دون اتصال.' })),
      h('div', { class: 'vsz', text: 'عربي' }))));

  const DEF = { name: 'صوت النظام الافتراضي', lang: 'ar', local: true, ar: true, isDefault: true };
  const advBox = h('div', { class: 'set-card', id: 'adv-voices', hidden: true });
  const advBtn = h('button', {
    class: 'btn plain', 'aria-expanded': 'false', 'aria-controls': 'adv-voices',
    onclick: () => {
      const open = advBox.hidden;
      advBox.hidden = !open;
      advBtn.setAttribute('aria-expanded', String(open));
      advBtn.querySelector('span').textContent = open ? 'إغلاق أصوات الجهاز' : 'أصوات الجهاز (متقدم)';
    },
  }, ico('list'), h('span', { text: 'أصوات الجهاز (متقدم)' }));

  const list = [DEF, ...voices];
  for (const vo of list.slice(0, 12)) {
    const on = cur ? vo.name === cur : !!vo.isDefault;
    const title = vo.isDefault ? 'صوت النظام' : (vo.ar ? 'عربي' : (vo.lang || 'لغة أخرى'));
    const sub = vo.isDefault ? 'الصوت الحالي في النظام' : vo.name;
    advBox.append(h('div', { class: 'voice' + (on ? ' on' : ''), role: 'radio', 'aria-checked': String(on), tabindex: '0',
      onclick: () => selectVoice(vo),
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectVoice(vo); } } },
      h('div', { class: 'radio' }),
      h('div', { class: 'vb' }, ico('speaker')),
      h('div', { class: 'vt' },
        h('div', { class: 'vn', text: title }),
        h('div', { class: 'vd', text: sub })),
      h('div', { class: 'vsz', text: vo.local ? 'على الجهاز' : 'يحتاج تحميل' })
    ));
  }
  if (voices.length <= 1) {
    advBox.append(h('div', { class: 'row', style: { borderBottom: '0' } },
      h('div', { class: 'rs', text: 'النظام لا يوفّر أصواتًا إضافية الآن. بعد تنزيل صوت عربي من إعدادات النظام ستجده هنا بعد «تحديث الأصوات».' })));
  }
  v.append(advBtn);
  v.append(advBox);
  v.append(h('div', { class: 'btnrow' },
    h('button', { class: 'btn plain', onclick: testVoice }, ico('volume'), h('span', { text: 'اختبر الصوت' })),
    h('button', { class: 'btn plain', onclick: refreshVoices }, ico('spark'), h('span', { text: 'تحديث الأصوات' }))
  ));

  // ---------- السرعة ----------
  const rate = S.player.rate || S.settings.rate || 1;
  v.append(h('div', { class: 'set-h', text: 'سرعة القراءة' }));
  const rateVal = h('b', { text: '×' + arDecimal(rate, 1) });
  const slider = h('input', {
    type: 'range', min: '0.5', max: '2', step: '0.1', value: String(rate),
    oninput: (e) => {
      const r = +e.target.value;
      rateVal.textContent = '×' + arDecimal(r, 1);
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
        toast(m ? 'سيتوقف بعد ' + pluralAr(m, MIN_FORMS) : 'تم إلغاء مؤقت النوم');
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
    const sw = h('div', { class: 'switch' + (on ? ' on' : ''), 'aria-hidden': 'true' });
    const flip = () => {
      const now = !S.settings[key];
      saveSetting(key, now);
      sw.classList.toggle('on', now);
      row.setAttribute('aria-checked', String(now));
    };
    const row = h('div', {
      class: 'row', role: 'switch', 'aria-checked': String(on), tabindex: '0',
      onclick: flip,
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } },
    }, h('div', {}, h('div', { class: 'rl', text: title }), h('div', { class: 'rs', text: sub })), sw);
    c2.append(row);
  };
  toggle('descImages', 'وصف الصور والأشكال', 'يتقال وصف قصير قبل قراءة التعليق');
  toggle('tableCells', 'قراءة الجداول خلية خلية', 'مع اسم العمود قبل كل قيمة');
  toggle('skipRunning', 'تخطي الرؤوس والتذييلات المتكررة', 'أرقام الصفحات وشعارات الملفات');
  toggle('autoScroll', 'تحريك الشاشة مع القراءة', 'يتبع الجملة التي تُقرأ');
  v.append(c2);

  // ---------- الصوت السحابي (اختياري، في نسخة الأندرويد فقط) ----------
  const cloudBridge = typeof window !== 'undefined' && window.AndroidTTS && typeof window.AndroidTTS.cloudTts === 'function';
  if (cloudBridge) {
    try {
    v.append(h('div', { class: 'set-h', text: 'إضافات' }));
    const key = String(S.settings.cloudKey || '').trim();
    const cloudBox = h('div', { class: 'set-card', id: 'cloud-box', hidden: !cloudOpen });
    const cloudBtn = h('button', {
      class: 'btn plain', 'aria-expanded': String(cloudOpen), 'aria-controls': 'cloud-box',
      onclick: () => {
        cloudOpen = cloudBox.hidden;
        cloudBox.hidden = !cloudOpen;
        cloudBtn.setAttribute('aria-expanded', String(cloudOpen));
        cloudBtn.querySelector('span').textContent = cloudOpen ? 'إغلاق الصوت السحابي' : 'الصوت السحابي (اختياري)';
      },
    }, ico('cloud'), h('span', { text: cloudOpen ? 'إغلاق الصوت السحابي' : 'الصوت السحابي (اختياري)' }));
    v.append(cloudBtn);

    let keyBusy = false;
    const saveKey = async (raw) => {
      if (keyBusy) return;
      const k = String(raw || '').trim();
      if (k.length < 20) { toast('المفتاح قصير. انسخه كاملًا من صفحة المفتاح.'); return; }
      keyBusy = true;
      await saveSetting('cloudKey', k);
      cloudOpen = true;
      renderSettings(); // الواجهة تُرسم أولًا، والفحص يجري بعدها
      toast('جارٍ فحص المفتاح');
      try {
        await testKey(k);
        await saveSetting('cloudOn', false);
        wantConsent = true;
        toast('المفتاح يعمل. فعّل الصوت السحابي من مفتاح التحكم أدناه.');
      } catch (e) {
        if (e && (e.status === 400 || e.status === 401 || e.status === 403)) {
          await saveSetting('cloudKey', '');
          toast('المفتاح غير صالح. تأكد أنه من صفحة المفتاح.');
        } else {
          toast('تعذّر فحص المفتاح الآن. تحقق من الاتصال ثم جرّب مرة أخرى.');
        }
      } finally {
        keyBusy = false;
      }
      renderSettings();
    };

    const openKeyPage = () => {
      const url = 'https://aistudio.google.com/apikey';
      try {
        if (window.AndroidTTS && typeof window.AndroidTTS.openUrl === 'function') { window.AndroidTTS.openUrl(url); return; }
      } catch (e) {}
      try { window.open(url, '_blank'); } catch (e) { toast('افتح المتصفح ثم صفحة المفتاح'); }
    };

    if (!key) {
      cloudBox.append(h('div', { class: 'rl', text: 'الصوت السحابي' }));
      cloudBox.append(h('div', { class: 'rs', style: { marginTop: '4px' }, text: 'ميزة اختيارية تحتاج مفتاحًا خاصًا بك من Google. التطبيق يعمل كاملًا بدونها بصوت الجهاز.' }));
      cloudBox.append(h('div', { class: 'rs', style: { marginTop: '4px' }, text: 'المفتاح يُحفظ على هذا الجهاز وحده، ولا يُرسل إلى أي جهة غير Google.' }));
      const form = h('div', { hidden: true });
      const keyIn = h('input', { type: 'password', id: 'cloud-key-in', dir: 'ltr', placeholder: 'الصق المفتاح هنا', autocomplete: 'off', spellcheck: 'false' });
      form.append(keyIn);
      form.append(h('div', { class: 'btnrow' },
        h('button', { class: 'btn plain', onclick: openKeyPage }, ico('link'), h('span', { text: 'افتح صفحة المفتاح' })),
        h('button', { class: 'btn primary', onclick: () => saveKey(keyIn.value) }, ico('check'), h('span', { text: 'حفظ' }))));
      const startRow = h('div', { class: 'btnrow', style: { marginTop: '10px' } },
        h('button', { class: 'btn plain', onclick: () => { form.hidden = false; startRow.style.display = 'none'; setTimeout(() => keyIn.focus(), 80); } }, ico('cloud'), h('span', { text: 'تشغيل الصوت السحابي' })));
      cloudBox.append(startRow);
      cloudBox.append(form);
    } else {
      cloudBox.append(h('div', { class: 'row' },
        h('div', {}, h('div', { class: 'rl', text: 'المفتاح محفوظ' }),
          h('div', { class: 'rs', dir: 'ltr', style: { textAlign: 'right' }, text: maskKey(key) })),
        h('button', { class: 'btn plain', onclick: () => {
          const inp = h('input', { type: 'password', dir: 'ltr', placeholder: 'المفتاح الجديد', autocomplete: 'off' });
          sheet(h('div', {},
            h('h3', { text: 'تغيير المفتاح' }),
            h('div', { class: 'sd', text: 'الصق المفتاح الجديد. يُحفظ على هذا الجهاز فقط.' }),
            inp,
            h('div', { class: 'btnrow' },
              h('button', { class: 'btn primary', onclick: async () => { await saveKey(inp.value); closeSheet(); } }, h('span', { text: 'حفظ' })),
              h('button', { class: 'btn plain', onclick: closeSheet, text: 'إلغاء' }))));
          setTimeout(() => inp.focus(), 80);
        } }, h('span', { text: 'تغيير' }))));

      // سويتش مثل بقية التطبيق، والحالة مكتوبة بجانبه
      const stateLine = h('div', { class: 'rs', text: '' });
      const sw = h('div', { class: 'switch' + (S.settings.cloudOn ? ' on' : ''), 'aria-hidden': 'true' });
      const paint = () => {
        stateLine.textContent = S.settings.cloudOn
          ? 'مُشغَّل — يقرأ بصوت Gemini، ويعود لصوت الجهاز عند انقطاع الاتصال.'
          : 'متوقف — يقرأ بصوت الجهاز.';
      };
      paint();
      // بطاقة الموافقة: تظهر مرة واحدة لكل تثبيت قبل أول قراءة سحابية
      const consentCard = h('div', { class: 'set-card', id: 'cloud-consent', hidden: true, style: { border: '1px solid var(--line)' } },
        h('div', { class: 'rl', text: 'قبل أول قراءة سحابية' }),
        h('div', { class: 'rs', style: { marginTop: '6px' }, text: 'عند تشغيل الصوت السحابي يُرسل نص المستند إلى Google لتحويله إلى صوت.' }),
        h('div', { class: 'rs', style: { marginTop: '4px' }, text: 'في الخطة المجانية قد تُستخدم البيانات لتحسين خدمات Google، وهذه الخطة غير مخصَّصة للمعلومات الحساسة أو الخاصة.' }),
        h('div', { class: 'rs', style: { marginTop: '4px' }, text: 'أما صوت الجهاز فلا يمر عبر خدمة Google.' }),
        h('div', { class: 'rs', style: { marginTop: '4px' }, text: 'ويمكنك إيقاف الصوت السحابي في أي وقت من الإعدادات.' }),
        h('div', { class: 'btnrow', style: { marginTop: '10px' } },
          h('button', { class: 'btn primary', onclick: async () => {
            wantConsent = false;
            await saveSetting('cloudConsent', true);
            await saveSetting('cloudOn', true);
            renderSettings();
          } }, h('span', { text: 'فهمت' })),
          h('button', { class: 'btn plain', onclick: () => {
            wantConsent = false;
            consentCard.hidden = true;
            if (cloudBox.firstChild) cloudBox.insertBefore(consentCard, cloudBox.firstChild);
          }, text: 'إلغاء' })));

      const flip = async () => {
        if (!S.settings.cloudOn && !S.settings.cloudConsent) {
          consentCard.hidden = false;
          if (cloudBox.firstChild !== consentCard) cloudBox.insertBefore(consentCard, cloudBox.firstChild);
          return;
        }
        S.settings.cloudOn = !S.settings.cloudOn;
        await saveSetting('cloudOn', S.settings.cloudOn);
        sw.classList.toggle('on', !!S.settings.cloudOn);
        cloudRow.setAttribute('aria-checked', String(!!S.settings.cloudOn));
        paint();
      };
      const cloudRow = h('div', {
        class: 'row', role: 'switch', 'aria-checked': String(!!S.settings.cloudOn), tabindex: '0',
        onclick: flip,
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } },
      }, h('div', {}, h('div', { class: 'rl', text: 'استخدام الصوت السحابي' }), stateLine), sw);
      cloudBox.append(cloudRow);
      cloudBox.append(consentCard);
      if (wantConsent && !S.settings.cloudConsent) {
        consentCard.hidden = false;
        cloudBox.insertBefore(consentCard, cloudBox.firstChild);
      }

      const voiceRow = h('div', { class: 'row', style: { display: 'block' } },
        h('div', { class: 'rl', text: 'الصوت' }),
        h('div', { class: 'presets' }, ...CLOUD_VOICES.map((vo) => h('button', {
          class: S.settings.cloudVoice === vo.id ? 'on' : '',
          onclick: async () => {
            S.settings.cloudVoice = vo.id;
            await saveSetting('cloudVoice', vo.id);
            renderSettings();
          },
        }, vo.label))));
      cloudBox.append(voiceRow);
      const infoRow = h('div', { class: 'note-plain', text: '…' });
      cloudBox.append(infoRow);
      usageState().then(u => {
        infoRow.textContent = 'الاستخدام هذا الشهر: ' + pluralAr(u.used, CHAR_FORMS) + '. الرقم معلوماتي فقط ولا يمنع القراءة.';
      }).catch(() => { infoRow.textContent = ''; });

      // الصوت المحفوظ
      const cacheRow = h('div', { class: 'row' },
        h('div', {}, h('div', { class: 'rl', text: 'الصوت المحفوظ' }), h('div', { class: 'rs', text: '…' })),
        h('button', { class: 'btn plain', onclick: async () => {
          await clearCache();
          renderSettings();
          toast('مُسح الصوت المحفوظ');
        } }, h('span', { text: 'مسح' })));
      cloudBox.append(cacheRow);
      const cacheLine = cacheRow.querySelector('.rs');
      cacheStats().then(c => {
        cacheLine.textContent = c.count ? arDecimal(c.bytes / (1024 * 1024), 1) + ' ميجا في ' + pluralAr(c.count, SEG_FORMS) : 'لا يوجد صوت محفوظ';
      }).catch(() => { cacheLine.textContent = ''; });

      // آخر محاولة سحابية + تقرير تشخيص
      const diagRow = h('div', { class: 'note-plain', text: '' });
      cloudBox.append(diagRow);
      const copyDiag = async () => {
        const txt = await diagReport(S.settings);
        let ok = false;
        try { await navigator.clipboard.writeText(txt); ok = true; } catch (e) { ok = false; }
        if (ok) { toast('نُسخ تقرير التشخيص'); return; }
        sheet(h('div', {},
          h('h3', { text: 'تقرير التشخيص' }),
          h('div', { class: 'sd', text: 'حدّد النص وانسخه يدويًا.' }),
          h('div', { class: 'note', style: { whiteSpace: 'pre-wrap', direction: 'rtl' }, text: txt }),
          h('div', { class: 'btnrow' }, h('button', { class: 'btn plain', onclick: closeSheet, text: 'إغلاق' }))));
      };
      cloudBox.append(h('div', { class: 'btnrow' },
        h('button', { class: 'btn plain', onclick: copyDiag }, ico('copy'), h('span', { text: 'نسخ تقرير التشخيص' }))));
      lastAttemptStored().then((d) => {
        if (!d) { diagRow.textContent = ''; return; }
        const code = d.status ? String(d.status) : '—';
        const msg = (d.message || '').replace(/\s+/g, ' ').slice(0, 90);
        diagRow.textContent = 'آخر محاولة: ' + code + (d.model ? ' · ' + d.model : '') + (msg ? ' — ' + msg : '');
      }).catch(() => { diagRow.textContent = ''; });
    }
    v.append(cloudBox);
      } catch (e) { /* قسم اختياري: لا نكسر شاشة الإعدادات */ }
  }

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
  info.append(h('div', { class: 'row', onclick: () => confirmSheet('مسح كل البيانات', 'سيتم حذف كل المستندات ومواضع الاستماع من الجهاز، ولا يمكن التراجع.', 'امسح', clearAll) },
    h('div', {}, h('div', { class: 'rl', text: 'مسح كل البيانات' }), h('div', { class: 'rs', text: 'حذف المكتبة بالكامل من الجهاز' })), ico('trash')));
  v.append(info);
  v.append(h('div', { class: 'note', style: { marginTop: '12px' } }, ico('lock'),
    h('span', { text: 'يُحسب كل شيء على جهازك: الاستخراج، والتعرّف الضوئي، والترتيب. ولا يُرسل أي ملف إلى أي سيرفر.' })));

  navigator.storage?.estimate?.().then(est => {
    const el = document.getElementById('store-size');
    if (el) el.textContent = `${pluralAr(S.docs.length, DOC_FORMS)}، ${fmtSize(est.usage || 0)}`;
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
  toast('تم تغيير الصوت');
}

function refreshVoices() {
  const before = S.voices.filter(v => v.ar).length;
  onVoicesReady((vs) => {
    S.voices = vs;
    const ar = vs.filter(v => v.ar);
    renderSettings();
    if (!ar.length) toast('لا يوجد صوت عربي — غيّر محرّك الصوت إلى Google ثم نزّل بيانات الصوت العربية');
    else toast('تلقّى التطبيق ' + pluralAr(ar.length, VOICE_FORMS) + (ar.length === before ? ' (نفس العدد السابق)' : ''));
  });
}

function testVoice() {
  const txt = 'اختبار لصوت القراءة في تطبيق مسموع. لو سمعت الجملة بوضوح، الصوت جاهز.';
  const engine = speakSample(txt, () => {});
  if (engine === 'none') { toast('تعذّر تشغيل الصوت على هذا الجهاز'); return; }
  toast(engine === 'native' ? 'يتحدث بمحرّك الصوت على الجهاز…' : 'يتحدث بمحرّك المتصفح…');
}

async function clearAll() {
  const docs = await db.all('docs');
  for (const d of docs) await db.deleteDoc(d.id);
  const blobs = await db.all('blobs');
  for (const b of blobs) await db.del('blobs', b.id);
  S.docs = [];
  location.hash = '#/library';
  toast('تم مسح كل البيانات');
}
