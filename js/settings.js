// الإعدادات: الأصوات والقراءة والمظهر
import { S, saveSetting, applyTheme, APP_VERSION } from './state.js';
import { h, ico, toast, sheet, closeSheet, confirmSheet } from './ui.js';
import { listVoices, pickVoice, onVoicesReady, speakSample, arabicVoiceState, openTtsSettings, engineInfo, engineLabel } from './tts.js';
import { arNum, arDecimal, fmtSize, fmtDuration, pluralAr, SEG_FORMS, DOC_FORMS, MIN_FORMS, CHAR_FORMS, VOICE_FORMS } from './textfix.js';
import { usageState, CLOUD_VOICES, testKey, maskKey, lastAttemptStored, diagReport, cacheStats, clearCache, probeService, probeSummaryAr, probeReasonAr, quotaState, pagesFromRequests, CHUNK_MAX, PROVIDERS, MICROSOFT_VOICES, providerOf, voiceOf } from './ttscloud.js';
import { db } from './db.js';

let cloudOpen = true;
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
  v.append(h('div', { class: 'set-h', text: 'صوت الجهاز' }));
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
    class: 'row linkrow', 'aria-expanded': 'false', 'aria-controls': 'adv-voices',
    onclick: () => {
      const open = advBox.hidden;
      advBox.hidden = !open;
      advBtn.setAttribute('aria-expanded', String(open));
      advBtn.querySelector('span').textContent = open ? 'إخفاء بقية الأصوات' : 'بقية أصوات الجهاز';
    },
  }, h('div', {}, h('div', { class: 'rl', text: 'بقية أصوات الجهاز' }),
    h('div', { class: 'rs', text: 'قائمة أصوات النظام المتاحة' })),
  h('span', { class: 'chev', text: '‹' }));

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
  v.append(h('div', { class: 'btnrow tight' },
    h('button', { class: 'btn plain small', onclick: testVoice }, ico('volume'), h('span', { text: 'اختبر الصوت' })),
    h('button', { class: 'btn plain small', onclick: refreshVoices }, ico('spark'), h('span', { text: 'تحديث الأصوات' }))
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
  toggle('tableCells', 'قراءة الجداول خلية خلية', 'مع اسم العمود قبل كل قيمة');
  toggle('skipRunning', 'تخطي الرؤوس والتذييلات المتكررة', 'أرقام الصفحات وشعارات الملفات');
  toggle('autoScroll', 'تحريك الشاشة مع القراءة', 'يتبع الجملة التي تُقرأ');
  v.append(c2);

  // ---------- الصوت السحابي (اختياري، في نسخة الأندرويد فقط) ----------
  const cloudBridge = typeof window !== 'undefined' && window.AndroidTTS
    && (typeof window.AndroidTTS.edgeTts === 'function' || typeof window.AndroidTTS.cloudTts === 'function');
  if (cloudBridge) {
    try {
    v.append(h('div', { class: 'set-h', text: 'الصوت السحابي' }));
    const key = String(S.settings.cloudKey || '').trim();
    const cloudBox = h('div', { class: 'set-card', id: 'cloud-box' });
    const provider = providerOf(S.settings);
    const providerRow = h('div', { class: 'row', style: { display: 'block' } },
      h('div', { class: 'rl', text: 'مزوّد الصوت' }),
      h('div', { class: 'presets' }, ...Object.keys(PROVIDERS).map((id) => h('button', {
        class: provider === id ? 'on' : '',
        onclick: async () => {
          await saveSetting('cloudProvider', id);
          if (id === 'microsoft') await saveSetting('cloudVoice', voiceOf({ cloudProvider: 'microsoft' }));
          else await saveSetting('cloudVoice', 'Kore');
          renderSettings();
        },
      }, PROVIDERS[id].label))));
    cloudBox.append(providerRow);

    // بطاقة مايكروسوفت: بلا مفتاح وبلا حساب، ويحتاج اتصالًا بالإنترنت.
    const appendMicrosoft = (box) => {
      box.append(h('div', { class: 'rs', style: { marginTop: '6px' }, text: 'مجاني بلا مفتاح وبلا حساب. يحتاج اتصالًا بالإنترنت، ويُرسل نص المستند إلى خدمة مايكروسوفت لتحويله إلى صوت.' }));
      const sw = h('div', { class: 'switch' + (S.settings.cloudOn ? ' on' : ''), 'aria-hidden': 'true' });
      const stateLine = h('div', { class: 'rs', text: '' });
      const paint = () => {
        stateLine.textContent = S.settings.cloudOn
          ? 'مفعّل — يقرأ بصوت مايكروسوفت، وإن تعذّر ظهر كارت تختار منه.'
          : 'متوقف — يقرأ بصوت الجهاز.';
      };
      paint();
      const row = h('div', {
        class: 'row', role: 'switch', 'aria-checked': String(!!S.settings.cloudOn), tabindex: '0',
        onclick: async () => {
          S.settings.cloudOn = !S.settings.cloudOn;
          await saveSetting('cloudOn', S.settings.cloudOn);
          sw.classList.toggle('on', !!S.settings.cloudOn);
          row.setAttribute('aria-checked', String(!!S.settings.cloudOn));
          paint();
        },
      }, h('div', {}, h('div', { class: 'rl', text: 'استخدام صوت مايكروسوفت' }), stateLine), sw);
      box.append(row);
      const cur = voiceOf(S.settings);
      const voicesRow = h('div', { class: 'row', style: { display: 'block' } },
        h('div', { class: 'rl', text: 'الصوت' }),
        h('div', { class: 'presets' }, ...MICROSOFT_VOICES.map((vo) => h('button', {
          class: cur === vo.id ? 'on' : '',
          onclick: async () => {
            await saveSetting('cloudVoice', vo.id);
            renderSettings();
            toast('الصوت: ' + vo.label);
          },
        }, vo.label.split(' — ')[0]))));
      box.append(voicesRow);
      box.append(h('div', { class: 'note-plain', text: 'سرعة القراءة من الشريط أعلاه تُرسل إلى الخدمة مباشرة.' }));
      const cacheRow = h('div', { class: 'row' },
        h('div', {}, h('div', { class: 'rl', text: 'الصوت المحفوظ' }), h('div', { class: 'rs', id: 'ms-cache-line', text: '…' })),
        h('button', { class: 'btn plain', id: 'ms-cache-clear', disabled: true, onclick: async () => {
          await clearCache();
          renderSettings();
          toast('مُسح الصوت المحفوظ');
        } }, h('span', { text: 'مسح' })));
      box.append(cacheRow);
      cacheStats().then(c => {
        const line = document.getElementById('ms-cache-line');
        if (line) line.textContent = c.count ? arDecimal(c.bytes / (1024 * 1024), 1) + ' ميجا في ' + pluralAr(c.count, SEG_FORMS) : 'لا يوجد صوت محفوظ';
        const cb = document.getElementById('ms-cache-clear');
        if (cb) { cb.disabled = !c.count; cb.style.opacity = c.count ? '1' : '0.45'; }
      }).catch(() => {});
    };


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

    if (provider === 'microsoft') {
      appendMicrosoft(cloudBox);
    } else if (!key) {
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
      const stateLine = h('div', { class: 'rs', id: 'cloud-toggle-sub', text: '' });
      const sw = h('div', { class: 'switch' + (S.settings.cloudOn ? ' on' : ''), 'aria-hidden': 'true' });
      const paint = () => {
        stateLine.textContent = S.settings.cloudOn
          ? 'مفعّل — يقرأ بصوت Gemini، وإن تعذّر ظهر كارت تختار منه.'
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

      if (provider === 'gemini') {
      const voiceRow = h('div', { class: 'row', style: { display: 'block' } },
        h('div', { class: 'rl', id: 'cloud-voice-label', text: 'نبرة الصوت السحابي' }),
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
      }

      // الصوت المحفوظ
      const cacheRow = h('div', { class: 'row' },
        h('div', {}, h('div', { class: 'rl', text: 'الصوت المحفوظ' }), h('div', { class: 'rs', text: '…' })),
        h('button', { class: 'btn plain', id: 'cache-clear', disabled: true, onclick: async () => {
          await clearCache();
          renderSettings();
          toast('مُسح الصوت المحفوظ');
        } }, h('span', { text: 'مسح' })));
      cloudBox.append(cacheRow);
      const cacheLine = cacheRow.querySelector('.rs');
      cacheStats().then(c => {
        cacheLine.textContent = c.count ? arDecimal(c.bytes / (1024 * 1024), 1) + ' ميجا في ' + pluralAr(c.count, SEG_FORMS) : 'لا يوجد صوت محفوظ';
        const cb = document.getElementById('cache-clear');
        if (cb) { cb.disabled = !c.count; cb.style.opacity = c.count ? '1' : '0.45'; }
      }).catch(() => { cacheLine.textContent = ''; });

      // تشخيص: صف واحد قابل للفتح، وفيه آخر محاولة وزر نسخ التقرير
      const diagRow = h('div', { class: 'note-plain', text: '' });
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
      const probeLine = h('div', { class: 'note-plain', id: 'probe-line', text: '' });
      const runProbe = async () => {
        const k = String(S.settings.cloudKey || '').trim();
        if (!k) { toast('احفظ المفتاح أولًا.'); return; }
        probeLine.textContent = 'جارٍ فحص الاتصال…';
        try {
          const res = await probeService(k);
          const reason = probeReasonAr(res);
          probeLine.textContent = reason ? reason + ' ' + probeSummaryAr(res) : probeSummaryAr(res);
        } catch (e) {
          probeLine.textContent = (e && e.message === 'cloud_unavailable')
            ? 'فحص الاتصال يعمل في نسخة الأندرويد فقط.'
            : 'تعذّر — لم يرجع الجسر أي نتيجة.';
        }
      };
      const diagBox = h('div', { class: 'set-card', id: 'diag-box', hidden: true },
        h('div', { class: 'btnrow tight' },
          h('button', { class: 'btn plain small', id: 'probe-btn', onclick: runProbe }, ico('cloud'), h('span', { text: 'فحص الاتصال' })),
          h('button', { class: 'btn plain small', onclick: copyDiag }, ico('copy'), h('span', { text: 'نسخ التقرير' }))),
        probeLine,
        diagRow);
      const diagBtn = h('button', {
        class: 'row linkrow', 'aria-expanded': 'false', 'aria-controls': 'diag-box',
        onclick: () => {
          const open = diagBox.hidden;
          diagBox.hidden = !open;
          diagBtn.setAttribute('aria-expanded', String(open));
          diagBtn.querySelector('span').textContent = open ? 'إخفاء التشخيص' : 'تشخيص';
        },
      }, h('div', {}, h('div', { class: 'rl', text: 'تشخيص' }),
        h('div', { class: 'rs', text: 'فحص الاتصال وتقرير الصوت السحابي' })),
      h('span', { class: 'chev', text: '‹' }));
      cloudBox.append(diagBtn);
      cloudBox.append(diagBox);
      lastAttemptStored().then((d) => {
        if (!d) { diagRow.textContent = ''; return; }
        const code = d.status ? String(d.status) : '—';
        const msg = (d.message || '').replace(/\s+/g, ' ').slice(0, 90);
        const stg = d.stage ? ' · المرحلة: ' + d.stage : '';
        diagRow.textContent = 'آخر محاولة: ' + code + (d.model ? ' · ' + d.model : '') + stg + (msg ? ' — ' + msg : '');
      }).catch(() => { diagRow.textContent = ''; });

      const quotaLine = provider === 'gemini' ? h('div', { class: 'note-plain', id: 'quota-line', text: '' }) : h('div', { class: 'note-plain', id: 'quota-line', text: '', hidden: true });
      if (provider === 'gemini') quotaState().then(q => {
        quotaLine.textContent = 'حصة النهاردة: استُخدم ' + arNum(q.totalUsed) + ' طلب من ' + arNum(q.limit * q.models.length)
          + '، والمتبقي ' + arNum(q.totalLeft) + ' طلب، ويكفي حوالي ' + arNum(pagesFromRequests(q.totalLeft)) + ' صفحة. تتجدد ١٠ صباحًا.';
        if (q.totalLeft < 5) { quotaLine.style.color = '#C0563A'; quotaLine.style.fontWeight = '700'; }
      }).catch(() => {});
      cloudBox.append(quotaLine);
      // الأهم أولًا: الحصة ثم الصوت المحفوظ
      try {
        cloudBox.insertBefore(quotaLine, cloudBox.firstChild);
        cloudBox.insertBefore(cacheRow, quotaLine.nextSibling);
      } catch (e) {}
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
    ['وصف الصور بالذكاء الاصطناعي', 'موديل رؤية يوصف الصورة قبل قراءتها؛ حاليًا يُقال وصف عام فقط'],
    ['الترجمة', 'ترجمة فقرة أو مستند كامل مع القراءة'],
    ['خط اليد', 'قراءة الملاحظات المكتوبة بخط اليد'],
    ['المزامنة بين الأجهزة', 'نسخة احتياطية مشفّرة بين الموبايل والكمبيوتر'],
  ]) soon.append(h('div', { class: 'row' }, h('div', {}, h('div', { class: 'rl', text: t1 }), h('div', { class: 'rs', text: t2 })),
    h('span', { class: 'state stopped', text: 'قريبًا' })));
  v.append(soon);

  // ---------- عن التطبيق ----------
  v.append(h('div', { class: 'set-h', text: 'عن التطبيق' }));
  const info = h('div', { class: 'set-card' });
  info.append(h('div', { class: 'row' }, h('div', {}, h('div', { class: 'rl', text: 'مسموع' }), h('div', { class: 'rs', text: 'الإصدار ' + arNum(APP_VERSION) + ' — قارئ بالصوت يعمل أوفلاين' }))));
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

  reorderSettingsSections(v);
}

// يعيد ترتيب أقسام الإعدادات: السحابي أولًا لأن الحصة هي القيد الحقيقي
function reorderSettingsSections(v) {
  const ORDER = ['الصوت السحابي', 'صوت الجهاز', 'سرعة القراءة', 'القراءة', 'مؤقت النوم', 'المظهر', 'قريبًا', 'عن التطبيق'];
  const kids = [...v.children];
  const blocks = [];
  let cur = null;
  for (const el of kids) {
    if (el.classList && el.classList.contains('hdr')) continue;
    if (el.classList && el.classList.contains('set-h')) {
      cur = { title: (el.textContent || '').trim(), nodes: [el] };
      blocks.push(cur);
    } else if (cur) cur.nodes.push(el);
  }
  const rank = (t) => { const i = ORDER.indexOf(t); return i < 0 ? 99 : i; };
  blocks.sort((a, b) => rank(a.title) - rank(b.title));
  const frag = document.createDocumentFragment();
  blocks.forEach(b => b.nodes.forEach(n => frag.append(n)));
  v.append(frag);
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
