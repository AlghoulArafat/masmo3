// الحالة العامة والإعدادات
import { db } from './db.js';

export const APP_VERSION = '1.0.9 (10)';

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
  tashkeel: false,
  skipRunning: true,
  autoScroll: true,
  cloudOn: false,
  cloudProvider: 'gemini',
  cloudKey: '',
  cloudRegion: '',
  cloudVoice: 'Kore',
};

export async function loadSettings() {
  const s = await db.settings();
  S.settings = { ...DEFAULTS, ...s };
  return S.settings;
}

export async function saveSetting(k, v) {
  S.settings[k] = v;
  await db.setSetting(k, v);
}

export function applyTheme() {
  const t = S.settings.theme || 'light';
  const dark = t === 'dark' || (t === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.setAttribute('content', dark ? '#101413' : '#14513F');
}
