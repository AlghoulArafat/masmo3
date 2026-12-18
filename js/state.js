// الحالة العامة والإعدادات
import { db } from './db.js';

export const APP_VERSION = '1.3.2 (24)';

export const S = {
  docs: [],
  settings: {},
  doc: null,
  blocks: [],
  segs: [],
  curSeg: 0,
  filter: 'all',
  q: '',
  sort: 'recent',
  player: null,
  voices: [],
  view: 'library',
  ready: false,
};

export const DEFAULTS = {
  rate: 1,
  voice: '',
  theme: 'light',
  sleepMin: 0,
  descImages: true,
  tableCells: true,
  cloudTashkeel: true,
  cloudConsent: false,
  skipRunning: true,
  autoScroll: true,
  cloudOn: true,
  cloudProvider: 'microsoft',
  cloudKey: '',
  cloudRegion: '',
  cloudVoice: 'ar-SA-HamedNeural',
};

// إعدادات حسّاسة تُحفظ في مكانين: قاعدة البيانات وذاكرة المتصفح الدائمة،
// حتى لا يرجع التبديل مقفولًا بعد إعادة التشغيل.
const MIRROR = ['cloudOn', 'cloudKey', 'cloudVoice', 'cloudConsent', 'cloudProvider', 'voice', 'rate', 'theme'];
const mirrorKey = (k) => 'masmo3.set.' + k;

function readMirror() {
  const o = {};
  try {
    for (const k of MIRROR) {
      const raw = window.localStorage.getItem(mirrorKey(k));
      if (raw !== null) o[k] = JSON.parse(raw);
    }
  } catch (e) {}
  return o;
}

function writeMirror(k, v) {
  try { window.localStorage.setItem(mirrorKey(k), JSON.stringify(v)); } catch (e) {}
}

// ترقية ١.٣.٠: مايكروسوفت يصبح المزوّد الافتراضي مرة واحدة، ومفتاح جيميني يبقى محفوظًا.
const MIGRATED = 'masmo3.set.provider130';

export async function loadSettings() {
  let s = {};
  try { s = await db.settings(); } catch (e) { s = {}; }
  S.settings = { ...DEFAULTS, ...readMirror(), ...s };
  try {
    if (!window.localStorage.getItem(MIGRATED)) {
      if (!S.settings.cloudProvider || S.settings.cloudProvider === 'gemini') {
        S.settings.cloudProvider = 'microsoft';
        S.settings.cloudVoice = 'ar-SA-HamedNeural';
        S.settings.cloudOn = true;
        try { await db.setSetting('cloudProvider', 'microsoft'); } catch (e) {}
        try { await db.setSetting('cloudVoice', 'ar-SA-HamedNeural'); } catch (e) {}
        try { await db.setSetting('cloudOn', true); } catch (e) {}
        writeMirror('cloudVoice', 'ar-SA-HamedNeural');
        writeMirror('cloudOn', true);
      }
      window.localStorage.setItem(MIGRATED, '1');
    }
  } catch (e) {}
  return S.settings;
}

export async function saveSetting(k, v) {
  S.settings[k] = v;
  if (MIRROR.includes(k)) writeMirror(k, v);
  try { await db.setSetting(k, v); } catch (e) {}
}

export function applyTheme() {
  const t = S.settings.theme || 'light';
  const dark = t === 'dark' || (t === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.setAttribute('content', dark ? '#101413' : '#14513F');
}
