// محرك القراءة الصوتية — Web Speech API بأصوات النظام على الجهاز
import { chunkForSpeech, speakableNumbers, estimateSeconds } from './textfix.js';
import { synthesize, cacheKeyOf, TTS_MODELS, setSessionInfo, chunkMaxLearned, learnChunkMax, CHUNK_MIN, CHUNK_MAX, FIRST_CHUNK, MS_CHUNK, providerOf, voiceOf, edgeRatePercent, MICROSOFT_VOICES } from './ttscloud.js';
import { S } from './state.js';
import { forSpeech } from './speech.js';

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
    this._cloudSlow = false;
    this._cloudPending = false;
    this._cloudLate = false;
    this._cloudError = null;
    this._deviceMode = false;
    this._cloudTryStart = 0;
    this._chunkMax = 1200;
    this._lateMs = 15000;   // سطر «يتأخر» + زر صوت الجهاز
    this._hardMs = 40000;   // سقف المقطع ثم كارت الفشل
    this._cloudModels = [];
    this._session = { chunk: 0, chars: 0, waitedMs: null, reason: '', models: [], fellBack: false };
    this._prefetch = new Map();
  }

  // المحرّك الشغّال فعلًا الآن: سحابي أو جهاز، مع سبب الرجوع للجهاز
  _cloudBusy() { return !!(this._cloudBusyUntil && Date.now() < this._cloudBusyUntil); }

  // يوقف الصوت السحابي فعلًا ويُبطل أي نداء معلّق أو مؤقّت بدء سريع
  _stopCloudAudio() {
    this._cloudSeq++;
    this._cloudPending = false;
    if (this._cloudFastTimer) { clearTimeout(this._cloudFastTimer); this._cloudFastTimer = null; }
    const a = this._cloudAudio;
    this._cloudAudio = null;
    if (a) {
      try { a.onended = null; a.onerror = null; a.pause(); a.currentTime = 0; a.removeAttribute('src'); a.load(); } catch (e) {}
    }
  }

  cloudConfigured() {
    return this._providerReady().ok;
  }

  // جاهزية المزوّد المختار: مايكروسوفت بلا مفتاح، وجيميني بمفتاح وموافقة.
  _providerReady() {
    const st = (typeof S !== 'undefined' && S.settings) || {};
    const b = typeof window !== 'undefined' ? window.AndroidTTS : null;
    const provider = providerOf(st);
    if (!st.cloudOn || !b) return { ok: false, reason: 'off', provider };
    if (provider === 'microsoft') {
      return typeof b.edgeTts === 'function' ? { ok: true, provider } : { ok: false, reason: 'bridge', provider };
    }
    if (!st.cloudConsent) return { ok: false, reason: 'noconsent', provider };
    if (!(st.cloudKey || '').trim()) return { ok: false, reason: 'nokey', provider };
    return typeof b.cloudTts === 'function' ? { ok: true, provider } : { ok: false, reason: 'bridge', provider };
  }

  engineState() {
    const st = (typeof S !== 'undefined' && S.settings) || {};
    const r = this._providerReady();
    if (st.cloudOn && !r.ok && (r.reason === 'noconsent' || r.reason === 'nokey')) return { kind: 'device', reason: r.reason };
    if (r.ok) {
      if (this._cloudError) return { kind: 'device', reason: 'error', error: this._cloudError };
      if (this._deviceMode) return { kind: 'device', reason: 'deviceMode' };
      if (this._cloudBusyUntil && Date.now() < this._cloudBusyUntil) return { kind: 'device', reason: 'busy' };
      if (this._cloudPending) {
        if (this._cloudLate) return { kind: 'cloud', pending: true, late: true, waited: Math.max(1, Math.round((Date.now() - this._cloudTryStart) / 1000)), label: 'الصوت السحابي يتأخر…' };
        return { kind: 'cloud', pending: true, label: 'جارٍ تحضير الصوت…' };
      }
      const voice = voiceOf(st);
      if (r.provider === 'microsoft') {
        const v = MICROSOFT_VOICES.find(x => x.id === voice);
        const name = v ? v.label.split(' — ')[0] : 'حامد';
        return { kind: 'cloud', voice, label: 'مايكروسوفت — ' + name };
      }
      const female = voice !== 'Alnilam';
      return { kind: 'cloud', voice, label: 'Gemini — ' + (female ? 'صوت نسائي' : 'صوت رجالي') };
    }
    return { kind: 'device' };
  }

  // حالة كارت الفشل، أو null
  cloudError() { return this._cloudError; }
  cloudLate() { return this._cloudLate && !this._cloudError; }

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
    this._stopCloudAudio();
    if (this._cloudError) { this._cloudError = null; this._cloudFailed = false; this._emit('cloudfail', null); }
    this.playing = true;
    this._cloudSlow = false;
    this._emit('state', true);
    this._emit('engine');
    this._speakCurrent();
  }

  pause() {
    this._stopCloudAudio();
    if (!this.playing) return;
    this.playing = false;
    this._emit('state', false);
    try { if (NATIVE) NATIVE.stop(); else synth.cancel(); } catch (e) {}
    this._cancelled = true;
  }

  toggle() { this.playing ? this.pause() : this.play(); }

  stop() {
    this._clearCloudTimers();
    this._cloudPending = false;
    this._cloudLate = false;
    this._cloudError = null;
    this._stopCloudAudio();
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
    const baseText = forSpeech(seg.text);
    const cloudReady = !!(S.settings.cloudOn && S.settings.cloudConsent && (S.settings.cloudKey || '').trim());
    let chunks;
    if (cloudReady) {
      // أول مقطع قصير لسرعة البدء، ثم بقية النص بسقف أكبر
      const head = chunkForSpeech(baseText, FIRST_CHUNK)[0] || baseText;
      const restText = baseText.slice(head.length).trim();
      const maxChunk = providerOf(S.settings) === 'microsoft' ? MS_CHUNK : (this._chunkMax || CHUNK_MAX);
      chunks = [head, ...(restText ? chunkForSpeech(restText, maxChunk) : [])];
    } else {
      chunks = chunkForSpeech(baseText, 170);
    }
    this.chunks = chunks;
    this.chunkIdx = 0;
    this._speakChunk();
  }

  _speakChunk(deviceOnly = false) {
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
    if (!deviceOnly && this.cloudConfigured() && !this._deviceMode && !this._cloudError && !this._cloudFailed && !this._cloudBusy() && this._cloudTry(text)) return;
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

  // يحضّر المقطع التالي في الخلفية حتى لا ينتظر المستخدم بعد الأول
  _prefetchNext() {
    let next = this.chunks && this.chunks[this.chunkIdx + 1];
    if (!next) {
      const seg = this.segs && this.segs[this.i + 1];
      if (seg && seg.text) next = chunkForSpeech(forSpeech(seg.text), 90)[0];
    }
    if (!next || this._prefetch.has(next)) return;
    const segIdx = this.chunks[this.chunkIdx + 1] ? this.i : this.i + 1;
    const chunkIdx = this.chunks[this.chunkIdx + 1] ? this.chunkIdx + 1 : 0;
    const p = synthesize(next, {
      provider: providerOf(S.settings),
      key: S.settings.cloudKey,
      region: S.settings.cloudRegion,
      voice: voiceOf(S.settings),
      rate: this.rate,
      tashkeel: providerOf(S.settings) === 'gemini',
      cacheKey: cacheKeyOf(S.doc && S.doc.id, segIdx, chunkIdx, voiceOf(S.settings), providerOf(S.settings) === 'microsoft' ? 'edge' : TTS_MODELS[0], providerOf(S.settings) === 'gemini', this.rate),
    }).then((r) => r.url).catch(() => null);
    this._prefetch.set(next, p);
  }

  _clearCloudTimers() {
    if (this._lateT) { clearTimeout(this._lateT); this._lateT = null; }
    if (this._hardT) { clearTimeout(this._hardT); this._hardT = null; }
    if (this._waitTick) { clearInterval(this._waitTick); this._waitTick = null; }
    if (this._busyT) { clearTimeout(this._busyT); this._busyT = null; }
  }

  _mapCloudError(err) {
    const st = (err && err.diag && err.diag.stage) || '';
    const code = err && err.code;
    const status = err && err.status;
    const msg = String((err && err.message) || '');
    if (err && err.provider === 'microsoft') {
      const toGemini = ' يمكنك أيضًا تحويل الصوت إلى Gemini من الإعدادات.';
      if (status === 403 || msg.indexOf('forbidden') >= 0) {
        return { kind: 'auth', detail: 'رفضت خدمة مايكروسوفت الطلب. تحقّق من ضبط الوقت والتاريخ في الجهاز ثم أعد المحاولة.' + toGemini, stage: st };
      }
      if (!status || status === 0) {
        return { kind: 'network', detail: 'تعذّر الاتصال بخدمة مايكروسوفت. تحقّق من اتصال الإنترنت ثم أعد المحاولة.' + toGemini, stage: st };
      }
      if (msg.indexOf('no_audio') >= 0) {
        return { kind: 'noaudio', detail: 'لم تُرجع خدمة مايكروسوفت صوتًا لهذا المقطع. أعد المحاولة.' + toGemini, stage: st };
      }
      if (status >= 500) {
        return { kind: 'server', detail: 'خدمة مايكروسوفت رجّعت خطأً (' + status + '). أعد المحاولة بعد قليل.' + toGemini, stage: st };
      }
      return { kind: 'other', detail: 'تعذّر تشغيل صوت مايكروسوفت. أعد المحاولة.' + toGemini, stage: st };
    }
    if (code === 'rate_limited' || status === 429) {
      const scope = (err && err.quotaScope) || 'unknown';
      if (scope === 'day') {
        return {
          kind: 'quota_day',
          detail: 'خلصت حصة الصوت السحابي النهاردة (١٠ طلبات لكل موديل في اليوم). ترجع ١٠ الصبح بتوقيت القاهرة.',
          stage: st,
          retryAfter: err && err.retryAfter,
        };
      }
      if (scope === 'minute') {
        return {
          kind: 'busy',
          detail: 'الخدمة مزدحمة الآن. جارٍ إعادة المحاولة بعد قليل، أو اقرأ بصوت الجهاز.',
          stage: st,
          retryAfter: err && err.retryAfter,
        };
      }
      return { kind: 'busy', detail: 'الخدمة مشغولة الآن. جرّب بعد قليل أو اقرأ بصوت الجهاز.', stage: st, retryAfter: err && err.retryAfter };
    }
    if (status === 401 || status === 403) return { kind: 'auth', detail: 'الخدمة رفضت المفتاح. راجع المفتاح في الإعدادات.', stage: st };
    if (msg.indexOf('cloud_timeout') === 0) return { kind: 'timeout', detail: 'لم يصل الصوت السحابي في الوقت المتوقع.', stage: st || 'client_timeout' };
    if (msg.indexOf('watchdog') >= 0) return { kind: 'timeout', detail: 'توقف الطلب عند ' + st + '.', stage: st };
    if (msg.indexOf('no_audio_in_response') >= 0) return { kind: 'noaudio', detail: 'الخدمة رجّعت ردًّا بلا صوت.', stage: st };
    if (status >= 500) return { kind: 'server', detail: 'خدمة الصوت رجّعت خطأً (' + status + ').', stage: st };
    if (status === 400 && err && err.rejectedLong) return { kind: 'toolong', detail: 'الخدمة رفضت المقطع الطويل.', stage: st };
    if (status === 400 || status === 404) return { kind: 'server', detail: 'الخدمة لم تقبل الطلب (' + status + ').', stage: st };
    if (!status || status === 0) return { kind: 'network', detail: 'تعذّر الوصول إلى الخدمة. تحقق من الاتصال ثم أعد المحاولة.', stage: st };
    return { kind: 'other', detail: 'تعذّر تحضير الصوت السحابي.', stage: st };
  }

  _cloudFail(info) {
    this._clearCloudTimers();
    this._cloudPending = false;
    this._cloudLate = false;
    this._cloudFailed = true;
    this._cloudError = info || { kind: 'other', detail: 'تعذّر تحضير الصوت السحابي.' };
    this._stopCloudAudio();
    this.playing = false;
    try { if (NATIVE) NATIVE.stop(); else synth.cancel(); } catch (e) {}
    this._emit('state', false);
    this._emit('engine');
    this._emit('cloudfail', this._cloudError);
    if (this._cloudError.kind === 'busy' && (this._cloudError.retryAfter || 0) >= 0) {
      const wait = Math.max(30000, (this._cloudError.retryAfter || 0) * 1000);
      this._cloudBusyUntil = Date.now() + wait;
      this._cloudError.retryAt = this._cloudBusyUntil;
      this._busyT = setTimeout(() => {
        if (this._deviceMode) return;
        if (!this._cloudError || this._cloudError.kind !== 'busy') return;
        this._cloudError = null;
        this._cloudFailed = false;
        this._cloudBusyUntil = 0;
        this._emit('engine');
        this._emit('cloudfail', null);
        if (!this.playing) this.play();
      }, wait);
    }
  }

  // المستخدم اختار صوت الجهاز: يفضل لآخر المستند
  useDeviceVoice() {
    this._clearCloudTimers();
    this._cloudSeq++;
    this._cloudPending = false;
    this._cloudLate = false;
    this._cloudError = null;
    this._cloudFailed = true;
    this._deviceMode = true;
    this._session.fellBack = true;
    this._session.reason = (this._session.reason || 'user_device');
    setSessionInfo(this._session);
    this._emit('engine');
    this._emit('cloudfail', null);
    if (this.playing) this._restartChunk();
    else this.play();
  }

  // العودة للمحاولة السحابية (زر «أعد المحاولة» أو «عُد إلى الصوت السحابي»)
  retryCloud() {
    this._clearCloudTimers();
    this._cloudSeq++;
    this._cloudError = null;
    this._cloudFailed = false;
    this._cloudBusyUntil = 0;
    this._cloudLate = false;
    this._deviceMode = false;
    this._session = { chunk: this.i, chars: 0, waitedMs: null, reason: '', models: [], fellBack: false };
    setSessionInfo(this._session);
    this._emit('engine');
    this._emit('cloudfail', null);
    if (this.playing) this._restartChunk();
    else this.play();
  }

  backToCloud() { this.retryCloud(); }

  _cloudTry(text) {
    const run = async () => {
      const ready = this._prefetch.get(text);
      if (ready) {
        const url = await ready;
        this._prefetch.delete(text);
        if (url) return url;
      }
      const res = await synthesize(text, {
        provider: providerOf(S.settings),
        key: S.settings.cloudKey,
        region: S.settings.cloudRegion,
        voice: voiceOf(S.settings),
        rate: this.rate,
        tashkeel: providerOf(S.settings) === 'gemini',
        cacheKey: cacheKeyOf(S.doc && S.doc.id, this.i, this.chunkIdx, voiceOf(S.settings), providerOf(S.settings) === 'microsoft' ? 'edge' : TTS_MODELS[0], providerOf(S.settings) === 'gemini', this.rate),
      });
      return res.url;
    };
    const token = ++this._cloudSeq;
    this._cloudPending = true;
    this._cloudLate = false;
    this._cloudTryStart = Date.now();
    this._session = { chunk: this.i, chars: text.length, waitedMs: null, reason: '', models: [], fellBack: false };
    this._emit('engine');
    // ١٥ ثانية: سطر «يتأخر» وزر صوت الجهاز، من غير أي تحويل تلقائي
    this._lateT = setTimeout(() => {
      if (token !== this._cloudSeq || !this.playing) return;
      this._cloudLate = true;
      this._emit('engine');
      this._emit('cloudlate', Math.round(this._lateMs / 1000));
      this._waitTick = setInterval(() => {
        if (token !== this._cloudSeq) { clearInterval(this._waitTick); this._waitTick = null; return; }
        this._emit('cloudlate', Math.round((Date.now() - this._cloudTryStart) / 1000));
      }, 1000);
    }, this._lateMs);
    // ٤٠ ثانية: سقف المقطع، وبعدها كارت الفشل
    this._hardT = setTimeout(() => {
      if (token !== this._cloudSeq || !this.playing) return;
      this._cloudSeq++;
      this._session.waitedMs = Date.now() - this._cloudTryStart;
      this._session.reason = 'timeout_40s';
      this._session.fellBack = true;
      setSessionInfo(this._session);
      this._cloudFail({ kind: 'timeout', detail: 'لم يصل الصوت السحابي في ' + Math.round(this._hardMs / 1000) + ' ثانية.', stage: 'client_cap' });
    }, this._hardMs);
    run().then((url) => {
      this._clearCloudTimers();
      this._cloudPending = false;
      this._cloudLate = false;
      if (!this.playing || token !== this._cloudSeq) return;
      if (!url) {
        this._session.reason = 'empty_url';
        this._session.fellBack = true;
        setSessionInfo(this._session);
        this._cloudFail({ kind: 'other', detail: 'لم يصل رابط الصوت.', stage: '' });
        return;
      }
      this._session.waitedMs = Date.now() - this._cloudTryStart;
      this._session.models = [TTS_MODELS[0]];
      this._session.fellBack = false;
      setSessionInfo(this._session);
      const a = new Audio(url);
      this._cloudAudio = a;
      this._cloudBusyUntil = 0;
      this._emit('engine');
      a.onended = () => { if (this.playing && token === this._cloudSeq) { this.chunkIdx++; this._speakChunk(); } };
      a.onerror = () => {
        this._session.reason = 'audio_playback_error';
        this._session.fellBack = true;
        setSessionInfo(this._session);
        this._cloudFail({ kind: 'other', detail: 'تعذّر تشغيل الملف الصوتي.', stage: 'audio' });
      };
      this._emit('speaking', text);
      a.play().catch(() => {
        this._session.reason = 'audio_blocked';
        this._session.fellBack = true;
        setSessionInfo(this._session);
        this._cloudFail({ kind: 'other', detail: 'تعذّر تشغيل الملف الصوتي.', stage: 'audio' });
      });
      this._prefetchNext();
    }).catch((err) => {
      this._clearCloudTimers();
      this._cloudPending = false;
      if (token !== this._cloudSeq) return;
      const info = this._mapCloudError(err);
      if (err && err.retryAfter) info.retryAfter = err.retryAfter;
      if (info.kind === 'toolong' && (this._chunkMax || 1200) > CHUNK_MIN) {
        this._chunkMax = Math.max(CHUNK_MIN, Math.floor((this._chunkMax || 1200) / 2));
        learnChunkMax(this._chunkMax).catch(() => {});
        this._cloudPending = false;
        this._cloudLate = false;
        this._emit('engine');
        this._emit('toastmsg', 'قُصّرت المقاطع لأن الخدمة رفضت الطويل');
        this._speakCurrent();
        return;
      }
      this._session.waitedMs = Date.now() - this._cloudTryStart;
      this._session.reason = info.kind + (info.stage ? ':' + info.stage : '');
      this._session.fellBack = true;
      this._session.models = (err && err.tried && err.tried.length) ? err.tried.slice() : [TTS_MODELS[0]];
      setSessionInfo(this._session);
      this._cloudFail(info);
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
