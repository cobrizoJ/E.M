/**
 * Web Speech API TTS wrapper:
 * - Single-utterance playback (0.75x / 1.0x)
 * - Sequential ReadAloud playlist playback with pause/resume, voice selection,
 *   shadowing gap, and real-time line + word boundary callbacks.
 */
(function () {
  let currentBtn = null;
  let cachedVoices = [];
  let queueSession = null;
  let rhythmSession = null;
  let playToken = 0;
  let startDelayTimer = null;

  function loadVoices() {
    if (!('speechSynthesis' in window)) return [];
    cachedVoices = window.speechSynthesis.getVoices();
    return cachedVoices;
  }

  if ('speechSynthesis' in window) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  function getEnglishVoices() {
    const voices = cachedVoices.length ? cachedVoices : loadVoices();
    const enVoices = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith('en'));
    const score = (v) => {
      let s = 0;
      const lang = (v.lang || '').toLowerCase();
      const name = v.name || '';
      if (lang === 'en-us') s += 20;
      else if (lang === 'en-gb') s += 15;
      else if (lang === 'en-au' || lang === 'en-ca') s += 10;

      if (/natural|neural|online/i.test(name)) s += 40;
      if (/google/i.test(name)) s += 28;
      if (/enhanced|premium/i.test(name)) s += 25;
      if (/siri/i.test(name)) s += 22;
      if (/aria|jenny|guy|samantha|daniel|ava|allison|alex|karen|moira|tessa/i.test(name)) {
        s += 18;
      }
      if (v.localService === false) s += 5;
      return s;
    };
    return enVoices.slice().sort((a, b) => score(b) - score(a));
  }

  /**
   * Normalize punctuation and spacing so Web Speech API phrasing and pauses sound natural.
   */
  function normalizeSpeechText(text) {
    return String(text || '')
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/\s*[—–]\s*/g, ', ')
      .replace(/\.{3,}/g, '. ')
      .replace(/([,.?!])([^\s"'])/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function pickEnglishVoice(voiceURI) {
    const enVoices = getEnglishVoices();
    if (!enVoices.length) return null;
    if (voiceURI) {
      const exact = enVoices.find((v) => v.voiceURI === voiceURI);
      if (exact) return exact;
    }
    return enVoices[0];
  }

  function stop() {
    playToken += 1;
    if (startDelayTimer) {
      clearTimeout(startDelayTimer);
      startDelayTimer = null;
    }
    if (queueSession) {
      queueSession.cancelled = true;
      if (queueSession.gapTimer) clearTimeout(queueSession.gapTimer);
      queueSession = null;
    }
    if (rhythmSession) {
      rhythmSession.cancelled = true;
      if (rhythmSession.gapTimer) clearTimeout(rhythmSession.gapTimer);
      if (typeof rhythmSession.onStop === 'function') rhythmSession.onStop();
      rhythmSession = null;
    }
    const wasActive =
      'speechSynthesis' in window &&
      (window.speechSynthesis.speaking || window.speechSynthesis.pending);
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (currentBtn) {
      currentBtn.classList.remove('playing');
      currentBtn = null;
    }
    return wasActive;
  }

  function scheduleAfterCancel(wasActive, token, fn) {
    if (token !== playToken) return;
    if (wasActive) {
      startDelayTimer = setTimeout(() => {
        startDelayTimer = null;
        if (token !== playToken) return;
        fn();
      }, 80);
    } else {
      fn();
    }
  }

  function speakWithRetry(utterance, token, onFail) {
    let retried = false;
    let started = false;
    let watchdog = null;

    const origStart = utterance.onstart;
    utterance.onstart = (e) => {
      started = true;
      if (watchdog) {
        clearTimeout(watchdog);
        watchdog = null;
      }
      if (origStart) origStart(e);
    };

    const origError = utterance.onerror;
    utterance.onerror = (e) => {
      if (watchdog) {
        clearTimeout(watchdog);
        watchdog = null;
      }
      if (token !== playToken) return;
      const errType = e && e.error;
      if (!retried && errType !== 'interrupted' && errType !== 'canceled') {
        retried = true;
        setTimeout(() => {
          if (token !== playToken) return;
          window.speechSynthesis.speak(utterance);
        }, 80);
        return;
      }
      if (origError) origError(e);
      if (onFail) onFail(e);
    };

    // Mobile Safari/Chrome guard: if cancel() -> speak() was silently dropped, retry once.
    watchdog = setTimeout(() => {
      watchdog = null;
      if (token !== playToken || started || retried) return;
      if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
        retried = true;
        window.speechSynthesis.speak(utterance);
      }
    }, 450);

    window.speechSynthesis.speak(utterance);
  }

  function speak(text, rate, btnEl, voiceURI, callbacks = {}) {
    if (!('speechSynthesis' in window)) {
      alert('이 브라우저는 음성 합성(Web Speech API)을 지원하지 않습니다.');
      return;
    }

    const wasActive = stop();
    const myToken = playToken;

    if (btnEl) {
      currentBtn = btnEl;
      btnEl.classList.add('playing');
    }

    if (typeof callbacks.onStart === 'function') {
      callbacks.onStart();
    }

    scheduleAfterCancel(wasActive, myToken, () => {
      const utterance = new SpeechSynthesisUtterance(normalizeSpeechText(text));
      const voice = pickEnglishVoice(voiceURI);
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang || 'en-US';
      utterance.rate = rate || 1.0;
      utterance.pitch = typeof callbacks.pitch === 'number' ? callbacks.pitch : 1.0;

      utterance.onend = () => {
        if (myToken !== playToken) return;
        if (btnEl) btnEl.classList.remove('playing');
        if (currentBtn === btnEl) currentBtn = null;
        if (typeof callbacks.onEnd === 'function') callbacks.onEnd();
      };

      utterance.onerror = () => {
        if (myToken !== playToken) return;
        if (btnEl) btnEl.classList.remove('playing');
        if (currentBtn === btnEl) currentBtn = null;
        if (typeof callbacks.onEnd === 'function') callbacks.onEnd();
      };

      speakWithRetry(utterance, myToken);
    });
  }

  /**
   * Play visual pronunciation segments sequentially with stress/reduction rate, pitch & volume.
   * segments: [{ text, rateMultiplier, pitch, volume, skip, gapMs }]
   */
  function playRhythm(segments, options = {}) {
    if (!('speechSynthesis' in window)) {
      alert('이 브라우저는 음성 합성(Web Speech API)을 지원하지 않습니다.');
      return;
    }
    const list = (Array.isArray(segments) ? segments : []).filter(
      (s) => s && (s.skip || normalizeSpeechText(s.text))
    );
    if (!list.length) return;

    const btnEl = options.btnEl || null;
    const wasActive = stop();
    const myToken = playToken;

    if (btnEl) {
      currentBtn = btnEl;
      btnEl.classList.add('playing');
    }

    const session = {
      token: myToken,
      cancelled: false,
      index: 0,
      gapTimer: null,
      baseRate: options.rate || 1.0,
      voiceURI: options.voiceURI || '',
      onSegmentStart: options.onSegmentStart || (() => {}),
      onSegmentEnd: options.onSegmentEnd || (() => {}),
      onComplete: options.onComplete || (() => {}),
      onStop: options.onStop || (() => {})
    };
    rhythmSession = session;

    function nextSegment() {
      if (session.cancelled || session.token !== playToken) return;
      if (session.index >= list.length) {
        rhythmSession = null;
        if (btnEl) btnEl.classList.remove('playing');
        if (currentBtn === btnEl) currentBtn = null;
        session.onComplete();
        return;
      }

      const idx = session.index;
      const seg = list[idx];
      if (seg.skip) {
        session.index += 1;
        session.gapTimer = setTimeout(nextSegment, 30);
        return;
      }

      const text = normalizeSpeechText(seg.text);
      session.onSegmentStart(idx, seg);

      const utterance = new SpeechSynthesisUtterance(text);
      const voice = pickEnglishVoice(session.voiceURI);
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang || 'en-US';
      const mult = typeof seg.rateMultiplier === 'number' ? seg.rateMultiplier : 1.0;
      utterance.rate = Math.max(0.55, Math.min(1.6, session.baseRate * mult));
      utterance.pitch = typeof seg.pitch === 'number' ? seg.pitch : 1.0;
      utterance.volume =
        typeof seg.volume === 'number' ? Math.max(0, Math.min(1, seg.volume)) : 1.0;

      utterance.onend = () => {
        if (session.cancelled || session.token !== playToken) return;
        session.onSegmentEnd(idx, seg);
        session.index += 1;
        const gap = typeof seg.gapMs === 'number' ? seg.gapMs : 45;
        session.gapTimer = setTimeout(nextSegment, gap);
      };

      utterance.onerror = () => {
        if (session.cancelled || session.token !== playToken) return;
        session.onSegmentEnd(idx, seg);
        session.index += 1;
        session.gapTimer = setTimeout(nextSegment, 40);
      };

      speakWithRetry(utterance, myToken);
    }

    scheduleAfterCancel(wasActive, myToken, nextSegment);
  }

  /**
   * Play a list of items sequentially with word-boundary highlighting.
   * items: [{ text: string }]
   */
  function playQueue(items, options = {}) {
    if (!('speechSynthesis' in window)) {
      alert('이 브라우저는 음성 합성(Web Speech API)을 지원하지 않습니다.');
      return;
    }

    stop();

    const session = {
      cancelled: false,
      paused: false,
      index: options.startIndex || 0,
      gapTimer: null,
      items,
      rate: options.rate || 1.0,
      voiceURI: options.voiceURI || '',
      shadowGapMs: options.shadowGapMs || 0,
      onLineStart: options.onLineStart || (() => {}),
      onWordBoundary: options.onWordBoundary || (() => {}),
      onLineEnd: options.onLineEnd || (() => {}),
      onComplete: options.onComplete || (() => {})
    };
    queueSession = session;

    function speakNext() {
      if (session.cancelled) return;
      if (session.index >= session.items.length) {
        queueSession = null;
        session.onComplete();
        return;
      }

      const idx = session.index;
      const item = session.items[idx];
      const text = normalizeSpeechText(item.text);

      session.onLineStart(idx, item);

      const utterance = new SpeechSynthesisUtterance(text);
      const voice = pickEnglishVoice(session.voiceURI);
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang || 'en-US';
      utterance.rate = session.rate;
      utterance.pitch = 1.0;

      utterance.onboundary = (event) => {
        if (session.cancelled) return;
        if (event.name === 'word' || typeof event.charIndex === 'number') {
          session.onWordBoundary(idx, event.charIndex, event.charLength);
        }
      };

      utterance.onend = () => {
        if (session.cancelled) return;
        session.onLineEnd(idx);
        session.index += 1;
        const delay = session.shadowGapMs > 0 ? session.shadowGapMs : 280;
        session.gapTimer = setTimeout(speakNext, delay);
      };

      utterance.onerror = () => {
        if (session.cancelled) return;
        session.onLineEnd(idx);
        session.index += 1;
        session.gapTimer = setTimeout(speakNext, 150);
      };

      window.speechSynthesis.speak(utterance);
    }

    speakNext();
  }

  function pauseQueue() {
    if (!queueSession || !('speechSynthesis' in window)) return false;
    if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
      window.speechSynthesis.pause();
      queueSession.paused = true;
      return true;
    }
    return false;
  }

  function resumeQueue() {
    if (!queueSession || !('speechSynthesis' in window)) return false;
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
      queueSession.paused = false;
      return true;
    }
    return false;
  }

  function isQueueActive() {
    return Boolean(queueSession && !queueSession.cancelled);
  }

  function isQueuePaused() {
    return Boolean(queueSession && queueSession.paused);
  }

  window.VloglishTTS = {
    getEnglishVoices,
    speak,
    playRhythm,
    stop,
    playQueue,
    pauseQueue,
    resumeQueue,
    isQueueActive,
    isQueuePaused
  };
})();
