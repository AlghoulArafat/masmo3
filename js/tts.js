// محرك القراءة الصوتية — Web Speech API بأصوات النظام على الجهاز
import { chunkForSpeech, speakableNumbers, estimateSeconds } from './textfix.js';
import { synthesize } from './ttscloud.js';
import { S } from './state.js';
import { tafqeet } from './tafqit.js';

const synth = window.speechSynthesis;
// جسر الصوت الأصلي في نسخة الأندرويد (أكثر ثباتًا من Web Speech داخل WebView)
const NATIVE = (typeof window !== 'undefined' && window.AndroidTTS) ? window.AndroidTTS : null;
let nativeSeq = 0;
const nativePending = new Map();
if (typeof window !== 'undefined') {
  window.__ttsEvent = (type, id, value) => {
    const rec = nativePending.get(id);
    if (!rec) return;
    if (type === 'range' && rec.onWord) rec.onWord(value);
    if (type === 'nolanguage') {
      nativePending.delete(id);
      if (rec.onEnd) rec.onEnd();
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('tts-nolanguage'));
      return;
    }
    if (type === 'end') { nativePending.delete(id); rec.onEnd(); }
    if (type === 'error') { nativePending.delete(id); rec.onEnd(); }
  };
}

export class Player {
  constructor(hooks = {}) {
    this.segs = [];
    this.i = 0;
    this.rate = 1;
    this.voice = null;
    this.playing = false;
    this.chunkIdx = 0;
    this.chunks = [];
    this.hooks = hooks;
    this.sleepAt = 0;
    this._sleepT = null;
    this._speaking = false;
    this._cancelled = false;
    this._wordIdx = -1;
    this._cloudSeq = 0;
    this._cloudFailed = false;
    this._cloudAudio = null;
    this._cloudBusyUntil = 0;
  }

  // المحرّك الشغّال فعلًا الآن: سحابي أو جهاز، مع سبب الرجوع للجهاز
  _cloudBusy() { return !!(this._cloudBusyUntil && Date.now() < this._cloudBusyUntil); }

  engineState() {
    const st = (typeof S !== 'undefined' && S.settings) || {};
    const bridge = typeof window !== 'undefined' && window.AndroidTTS && typeof window.AndroidTTS.cloudTts === 'function';
    if (st.cloudOn && bridge && !(st.cloudKey || '').trim()) return { kind: 'device', reason: 'nokey' };
    if (st.cloudOn && bridge) {
      if (this._cloudBusyUntil && Date.now() < this._cloudBusyUntil) return { kind: 'device', reason: 'busy' };
      if (this._cloudFailed) return { kind: 'device', reason: 'failed' };
      const female = (st.cloudVoice || 'Kore') !== 'Alnilam';
      return { kind: 'cloud', voice: st.cloudVoice || 'Kore', label: 'Gemini — ' + (female ? 'صوت نسائي' : 'صوت رجالي') };
    }
    return { kind: 'device' };
  }

  get current() { return this.segs[this.i] || null; }
  get total() { return this.segs.length; }

  load(segs, startIndex = 0) {
    this.stop();
    this.segs = segs || [];
    this.i = Math.min(Math.max(0, startIndex), Math.max(0, this.segs.length - 1));
    this._emit('segment', this.i);
  }

  setRate(r) { this.rate = Math.max(0.5, Math.min(2, +r || 1)); if (this.playing) this._restartChunk(); }

  setVoice(v) {
    this.voice = v || null;
    if (this.playing) this._restartChunk();
  }

  play() {
    if (!this.segs.length) return;
    if (this.playing) return;
    this.playing = true;
    this._emit('state', true);
    this._emit('engine');
    this._speakCurrent();
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    this._emit('state', false);
    try { if (NATIVE) NATIVE.stop(); else synth.cancel(); } catch (e) {}
    this._cancelled = true;
  }

  toggle() { this.playing ? this.pause() : this.play(); }

  stop() {
    this.playing = false;
    this._cancelled = true;
    this.chunks = [];
    this.chunkIdx = 0;
    try { if (NATIVE) NATIVE.stop(); else synth.cancel(); } catch (e) {}
    this._emit('state', false);
  }

  next() { this.seek(this.i + 1, this.playing); }
  prev() { this.seek(this.i - 1, this.playing); }

  seek(i, resume = false) {
    const was = this.playing || resume;
    this.stop();
    this.i = Math.min(Math.max(0, i), this.segs.length - 1);
    this._emit('segment', this.i);
    if (was) this.play();
    else this._emit('state', false);
  }

  _restartChunk() {
    const was = this.playing;
    this.stop();
    if (was) this.play();
  }

  _speakCurrent() {
    if (!this.playing) return;
    const seg = this.current;
    if (!seg) { this.playing = false; this._emit('state', false); this._emit('end'); return; }
    this._cancelled = false;
    this.chunks = chunkForSpeech(tafqeet(speakableNumbers(seg.text)), 170);
    this.chunkIdx = 0;
    this._speakChunk();
  }

  _speakChunk() {
    if (!this.playing) return;
    if (this.chunkIdx >= this.chunks.length) {
      // انتهى المقطع → التالي
      if (this.i >= this.segs.length - 1) {
        this.playing = false;
        this._emit('state', false);
        this._emit('end');
        return;
      }
      this.i++;
      this._emit('segment', this.i);
      if (this.sleepAt && Date.now() >= this.sleepAt) { this.stop(); this._emit('sleep'); return; }
      setTimeout(() => this._speakCurrent(), 60);
      return;
    }
    const text = this.chunks[this.chunkIdx];
    // المسار السحابي: يُجرَّب أولًا عند تشغيله، وأي فشل يعود لصوت الجهاز بلا توقف
    if (S.settings.cloudOn && (S.settings.cloudKey || '').trim() && !this._cloudFailed && !this._cloudBusy() && this._cloudTry(text)) return;
    if (NATIVE) {
      const id = 'n' + (++nativeSeq);
      const chunkOffset = this.chunks.slice(0, this.chunkIdx).join(' ').length + (this.chunkIdx ? 1 : 0);
      nativePending.set(id, {
        onWord: (ci) => this._emit('word', chunkOffset + ci),
        onEnd: () => {
          if (!this.playing) return;
          this.chunkIdx++;
          this._speakChunk();
        },
      });
      this._emit('speaking', text);
      try {
        NATIVE.speak(text, this.rate, (this.voice && this.voice.lang) || 'ar', id);
      } catch (err) { this._emit('error', String(err)); }
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = (this.voice && this.voice.lang) || 'ar-EG';
    if (this.voice) u.voice = this.voice;
    u.rate = this.rate;
    u.pitch = 1;
    u.volume = 1;
    const chunkOffset = this.chunks.slice(0, this.chunkIdx).join(' ').length + (this.chunkIdx ? 1 : 0);
    u.onboundary = (e) => {
      if (typeof e.charIndex === 'number') this._emit('word', chunkOffset + e.charIndex);
    };
    u.onend = () => {
      if (!this.playing) return;
      this.chunkIdx++;
      this._speakChunk();
    };
    u.onerror = (e) => {
      if (e.error === 'interrupted' || e.error === 'canceled' || this._cancelled) return;
      this._emit('error', e.error || 'خطأ في الصوت');
      this.playing = false;
      this._emit('state', false);
    };
    this._emit('speaking', text);
    try { synth.speak(u); } catch (err) { this._emit('error', String(err)); }
  }

  _cloudTry(text) {
    const run = async () => {
      const res = await synthesize(text, {
        provider: S.settings.cloudProvider,
        key: S.settings.cloudKey,
        region: S.settings.cloudRegion,
        voice: S.settings.cloudVoice,
        tashkeel: S.settings.cloudTashkeel !== false,
      });
      return res.url;
    };
    const token = ++this._cloudSeq;
    run().then((url) => {
      if (!this.playing || token !== this._cloudSeq) return;
      if (!url) { this._cloudFailed = true; this._speakChunk(); return; }
      const a = new Audio(url);
      this._cloudAudio = a;
      this._cloudBusyUntil = 0;
      this._emit('engine');
      a.onended = () => { if (this.playing && token === this._cloudSeq) { this.chunkIdx++; this._speakChunk(); } };
      a.onerror = () => { this._cloudFailed = true; this._speakChunk(); };
      this._emit('speaking', text);
      a.play().catch(() => { this._cloudFailed = true; this._speakChunk(); });
    }).catch((err) => {
      if (token !== this._cloudSeq) return;
      // 429: الخدمة مشغولة — نقرأ هذا المقطع بصوت الجهاز، ونعيد المحاولة سحابيًا بعد فترة
      if (err && err.code === 'rate_limited') {
        const wait = Math.max(30000, (err.retryAfter || 0) * 1000);
        clearTimeout(this._cloudRetry);
        this._cloudBusyUntil = Date.now() + wait;
        this._emit('engine');
        this._cloudRetry = setTimeout(() => {
          this._cloudFailed = false;
          this._cloudBusyUntil = 0;
          this._emit('engine');
        }, wait);
        this._speakChunk();
        return;
      }
      this._cloudFailed = true;
      this._emit('engine');
      this._speakChunk();
    });
    return true;
  }

  // ---- مؤقت النوم ----
  setSleep(minutes) {
    this.clearSleep();
    if (!minutes) return;
    this.sleepAt = Date.now() + minutes * 60000;
    this._sleepT = setInterval(() => {
      if (!this.sleepAt) return;
      const left = this.sleepAt - Date.now();
      this._emit('sleepTick', Math.max(0, Math.round(left / 1000)));
      if (left <= 0) { this.stop(); this.clearSleep(); this._emit('sleep'); }
    }, 1000);
    this._emit('sleepTick', minutes * 60);
  }
  clearSleep() {
    this.sleepAt = 0;
    if (this._sleepT) clearInterval(this._sleepT);
    this._sleepT = null;
  }

  _emit(ev, val) { const f = this.hooks[ev]; if (f) f(val); }
}

// ---- الأصوات ----
// 1 = يوجد صوت عربي على الجهاز، 0 = لا يوجد، -1 = غير معروف
export function arabicVoiceState() {
  try {
    if (NATIVE && NATIVE.arabicAvailable) return NATIVE.arabicAvailable();
  } catch (e) {}
  const vs = listVoices();
  if (vs.some(v => v.ar)) return 1;
  return -1;
}

// معلومات محرك الصوت الحالي على الجهاز
export function engineInfo() {
  try {
    if (NATIVE) {
      return {
        pkg: (NATIVE.engineName && NATIVE.engineName()) || '',
        arabic: NATIVE.arabicAvailable ? NATIVE.arabicAvailable() : -1,
      };
    }
  } catch (e) {}
  return { pkg: '', arabic: -1 };
}

export function engineLabel(pkg) {
  if (!pkg) return '';
  if (/google/i.test(pkg)) return 'Google';
  if (/samsung|SMT/i.test(pkg)) return 'Samsung';
  if (/pico/i.test(pkg)) return 'Pico';
  if (/huawei|honor/i.test(pkg)) return 'Huawei';
  if (/xiaomi|miui/i.test(pkg)) return 'Xiaomi';
  return pkg;
}

export function openTtsSettings() {
  try { if (NATIVE && NATIVE.openSettings) { NATIVE.openSettings(); return true; } } catch (e) {}
  return false;
}

// ينطق جملة واحدة بنفس المحرك المستخدم في القراءة (اختبار حقيقي)
export function speakSample(text, onDone) {
  text = tafqeet(speakableNumbers(text));
  if (NATIVE && NATIVE.isReady && NATIVE.isReady()) {
    const id = 't' + (++nativeSeq);
    let done = false;
    const finish = () => { if (!done) { done = true; if (onDone) onDone(); } };
    nativePending.set(id, { onEnd: finish, onWord: null });
    setTimeout(finish, 12000);
    try { NATIVE.speak(text, 1, 'ar', id); } catch (e) { finish(); }
    return 'native';
  }
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ar-EG';
    u.rate = 1;
    u.onend = () => onDone && onDone();
    u.onerror = () => onDone && onDone();
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
    return 'web';
  } catch (e) { onDone && onDone(); return 'none'; }
}

export function listVoices() {
  if (NATIVE && NATIVE.isReady && NATIVE.isReady()) {
    try {
      const raw = JSON.parse(NATIVE.voices() || '[]');
      if (raw.length) return raw.map(v => ({ name: v.name, lang: v.lang, local: true, ar: true }));
    } catch (e) {}
  }
  const all = synth ? synth.getVoices() : [];
  return all.map(v => ({
    name: v.name, lang: v.lang, local: v.localService,
    ar: /^ar/i.test(v.lang) || /arab/i.test(v.name),
  })).sort((a, b) => (b.ar - a.ar) || a.name.localeCompare(b.name));
}

export function pickVoice(preferredName) {
  const vs = synth ? synth.getVoices() : [];
  if (!vs.length) return null;
  if (preferredName) {
    const m = vs.find(v => v.name === preferredName);
    if (m) return m;
  }
  return vs.find(v => /^ar/i.test(v.lang)) || vs.find(v => /arab/i.test(v.name)) || vs[0];
}

export function onVoicesReady(cb) {
  if (!synth) { cb([]); return; }
  const go = () => cb(listVoices());
  if (synth.getVoices().length) go();
  synth.addEventListener?.('voiceschanged', go);
  setTimeout(go, 400);
  setTimeout(go, 1500);
}

export function totalSeconds(segs, rate = 1) {
  return (segs || []).reduce((a, s) => a + estimateSeconds(s.text, rate), 0);
}
