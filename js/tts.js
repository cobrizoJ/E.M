/**
 * Multi-Engine TTS Wrapper:
 * - Browser Web Speech API (default free engine, auto-prioritizes natural en-US / en-GB voices)
 * - OpenAI TTS (official voices: onyx, nova, alloy, echo, shimmer, fable)
 * - ElevenLabs TTS (official voices + custom Voice ID)
 * - Automatic fallback to Browser SpeechSynthesis if API key is missing or request fails
 * - Instant restart on re-click across all engines (playToken + AbortController + Audio stop)
 */
(function () {
  const VOICE_PRESETS = [
    // Browser (Free)
    {
      id: 'browser-auto',
      provider: 'browser',
      label: '브라우저 기본 음성 (미국/영국 자연스러운 보이스 자동)',
      langHint: ''
    },
    {
      id: 'browser-us',
      provider: 'browser',
      label: '미국 영어 우선 (en-US · 무료)',
      langHint: 'en-US'
    },
    {
      id: 'browser-gb',
      provider: 'browser',
      label: '영국 영어 우선 (en-GB · 무료)',
      langHint: 'en-GB'
    },
    // OpenAI TTS
    {
      id: 'openai-onyx',
      provider: 'openai',
      voice: 'onyx',
      label: '미국 차분한 남성 (OpenAI · Onyx)'
    },
    {
      id: 'openai-nova',
      provider: 'openai',
      voice: 'nova',
      label: '미국 또렷한 여성 (OpenAI · Nova)'
    },
    {
      id: 'openai-alloy',
      provider: 'openai',
      voice: 'alloy',
      label: '중립 내레이터 (OpenAI · Alloy)'
    },
    {
      id: 'openai-echo',
      provider: 'openai',
      voice: 'echo',
      label: '부드러운 남성 (OpenAI · Echo)'
    },
    {
      id: 'openai-shimmer',
      provider: 'openai',
      voice: 'shimmer',
      label: '따뜻한 여성 (OpenAI · Shimmer)'
    },
    {
      id: 'openai-fable',
      provider: 'openai',
      voice: 'fable',
      label: '영국/스토리텔링 톤 (OpenAI · Fable)'
    },
    // ElevenLabs TTS
    {
      id: 'elevenlabs-rachel',
      provider: 'elevenlabs',
      voiceId: '21m00Tcm4TlvDq8ikWAM',
      label: '미국 차분한 여성 (ElevenLabs · Rachel)'
    },
    {
      id: 'elevenlabs-adam',
      provider: 'elevenlabs',
      voiceId: 'pNInz6obpgDQGcFmaJgB',
      label: '미국 중저음 내레이터 (ElevenLabs · Adam)'
    },
    {
      id: 'elevenlabs-antoni',
      provider: 'elevenlabs',
      voiceId: 'ErXwobaYiN019PkySvjV',
      label: '미국 또렷한 남성 (ElevenLabs · Antoni)'
    },
    {
      id: 'elevenlabs-charlotte',
      provider: 'elevenlabs',
      voiceId: 'XB0fDUnXU5powFXDhCwa',
      label: '영국 세련된 여성 (ElevenLabs · Charlotte)'
    },
    {
      id: 'elevenlabs-custom',
      provider: 'elevenlabs',
      voiceId: '',
      label: '직접 입력한 ElevenLabs Voice ID'
    }
  ];

  let currentBtn = null;
  let cachedVoices = [];
  let queueSession = null;
  let rhythmSession = null;
  let playToken = 0;
  let startDelayTimer = null;
  let currentAbortController = null;
  let currentExternalAudio = null;
  const externalBlobCache = new Map(); // cacheKey -> objectUrl

  function getVoicePresets(provider = null) {
    if (!provider) return VOICE_PRESETS.slice();
    return VOICE_PRESETS.filter((p) => p.provider === provider);
  }

  function findPresetById(presetId) {
    return VOICE_PRESETS.find((p) => p.id === presetId) || VOICE_PRESETS[0];
  }

  function getSavedTtsConfig() {
    const saved =
      window.VloglishStorage && typeof window.VloglishStorage.loadState === 'function'
        ? window.VloglishStorage.loadState()
        : null;
    const ttsCfg = (saved && saved.ttsConfig) || {};
    const aiCfg = (saved && saved.aiConfig) || {};
    const provider = ttsCfg.provider || 'browser';
    const voicePreset = ttsCfg.voicePreset || 'browser-auto';
    let apiKey = ttsCfg.apiKey || '';
    if (!apiKey && provider === 'openai' && aiCfg.provider === 'openai' && aiCfg.apiKey) {
      apiKey = aiCfg.apiKey;
    }
    return {
      provider,
      voicePreset,
      apiKey,
      elevenLabsVoiceId: ttsCfg.elevenLabsVoiceId || ''
    };
  }

  function loadVoices() {
    if (!('speechSynthesis' in window)) return [];
    cachedVoices = window.speechSynthesis.getVoices();
    return cachedVoices;
  }

  if ('speechSynthesis' in window) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  function getEnglishVoices(preferredLang = '') {
    const voices = cachedVoices.length ? cachedVoices : loadVoices();
    const enVoices = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith('en'));
    const pref = String(preferredLang || '').toLowerCase();
    const score = (v) => {
      let s = 0;
      const lang = (v.lang || '').toLowerCase();
      const name = v.name || '';
      if (pref && lang === pref) s += 45;
      else if (pref && lang.startsWith(pref.split('-')[0])) s += 20;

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

  function pickEnglishVoice(voiceURI, preferredLang = '') {
    const enVoices = getEnglishVoices(preferredLang);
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
    if (currentAbortController) {
      currentAbortController.abort();
      currentAbortController = null;
    }
    if (currentExternalAudio) {
      currentExternalAudio.pause();
      currentExternalAudio.onended = null;
      currentExternalAudio.onerror = null;
      currentExternalAudio = null;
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

  function speakWithBrowser(text, myToken, wasActive, options = {}) {
    if (!('speechSynthesis' in window)) {
      if (options.btnEl) options.btnEl.classList.remove('playing');
      if (currentBtn === options.btnEl) currentBtn = null;
      alert('이 브라우저는 음성 합성(Web Speech API)을 지원하지 않습니다.');
      return;
    }

    const preset = findPresetById(options.voicePreset);
    const preferredLang = preset.provider === 'browser' ? preset.langHint || '' : '';

    scheduleAfterCancel(wasActive, myToken, () => {
      const utterance = new SpeechSynthesisUtterance(normalizeSpeechText(text));
      const voice = pickEnglishVoice(options.voiceURI, preferredLang);
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang || preferredLang || 'en-US';
      utterance.rate = options.rate || 1.0;
      utterance.pitch = typeof options.pitch === 'number' ? options.pitch : 1.0;

      utterance.onend = () => {
        if (myToken !== playToken) return;
        if (options.btnEl) options.btnEl.classList.remove('playing');
        if (currentBtn === options.btnEl) currentBtn = null;
        if (typeof options.onEnd === 'function') options.onEnd();
      };

      utterance.onerror = () => {
        if (myToken !== playToken) return;
        if (options.btnEl) options.btnEl.classList.remove('playing');
        if (currentBtn === options.btnEl) currentBtn = null;
        if (typeof options.onEnd === 'function') options.onEnd();
      };

      speakWithRetry(utterance, myToken);
    });
  }

  function cacheExternalBlobUrl(key, blob) {
    if (externalBlobCache.size >= 40) {
      const oldestKey = externalBlobCache.keys().next().value;
      const oldestUrl = externalBlobCache.get(oldestKey);
      if (oldestUrl) URL.revokeObjectURL(oldestUrl);
      externalBlobCache.delete(oldestKey);
    }
    const url = URL.createObjectURL(blob);
    externalBlobCache.set(key, url);
    return url;
  }

  function playExternalBlobUrl(blobUrl, rate, myToken, options = {}) {
    if (myToken !== playToken) return;
    const audio = new Audio(blobUrl);
    audio.playbackRate = rate || 1.0;
    currentExternalAudio = audio;

    audio.onended = () => {
      if (myToken !== playToken) return;
      currentExternalAudio = null;
      if (options.btnEl) options.btnEl.classList.remove('playing');
      if (currentBtn === options.btnEl) currentBtn = null;
      if (typeof options.onEnd === 'function') options.onEnd();
    };

    audio.onerror = () => {
      if (myToken !== playToken) return;
      const errCode = audio && audio.error ? audio.error.code : 'unknown';
      const src = audio.currentSrc || blobUrl;
      console.error('[TTS Audio Error]', { code: errCode, src });
      currentExternalAudio = null;
      if (typeof options.onFallback === 'function') {
        options.onFallback(`오디오 재생 실패 (code=${errCode}, src=${String(src).slice(0, 48)}) · 브라우저 음성으로 전환합니다.`);
      }
      speakWithBrowser(options._rawText || '', myToken, false, options);
    };

    audio.play().catch((err) => {
      if (myToken !== playToken) return;
      if (err && err.name === 'AbortError') return;
      const errCode = audio && audio.error ? audio.error.code : err && err.name ? err.name : 'unknown';
      const src = audio.currentSrc || blobUrl;
      console.error('[TTS Audio Play Rejected]', { code: errCode, src, error: err });
      currentExternalAudio = null;
      if (typeof options.onFallback === 'function') {
        options.onFallback(`오디오 재생 거부 (code=${errCode}, src=${String(src).slice(0, 48)}) · 브라우저 음성으로 전환합니다.`);
      }
      speakWithBrowser(options._rawText || '', myToken, false, options);
    });
  }

  async function fetchExternalTtsBlob(provider, text, opts, signal) {
    if (provider === 'openai') {
      const preset = findPresetById(opts.voicePreset);
      const voice = preset.provider === 'openai' && preset.voice ? preset.voice : 'nova';
      const speed = Math.max(0.25, Math.min(4.0, Number(opts.rate) || 1.0));
      const res = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${opts.apiKey}`
        },
        body: JSON.stringify({
          model: 'tts-1',
          input: text,
          voice,
          speed
        })
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`OpenAI TTS HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ''}`);
      }
      return res.blob();
    }

    if (provider === 'elevenlabs') {
      const preset = findPresetById(opts.voicePreset);
      const voiceId =
        opts.voicePreset === 'elevenlabs-custom'
          ? String(opts.elevenLabsVoiceId || '').trim()
          : (preset.provider === 'elevenlabs' && preset.voiceId) || '21m00Tcm4TlvDq8ikWAM';
      if (!voiceId) {
        throw new Error('ElevenLabs Voice ID가 비어 있습니다.');
      }
      const res = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
        {
          method: 'POST',
          signal,
          headers: {
            'Content-Type': 'application/json',
            'xi-api-key': opts.apiKey,
            Accept: 'audio/mpeg'
          },
          body: JSON.stringify({
            text,
            model_id: 'eleven_turbo_v2_5',
            voice_settings: { stability: 0.5, similarity_boost: 0.75 }
          })
        }
      );
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`ElevenLabs HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ''}`);
      }
      return res.blob();
    }

    throw new Error('Unsupported TTS provider');
  }

  /**
   * Unified TTS entry point supporting browser SpeechSynthesis, OpenAI TTS, and ElevenLabs
   * with automatic fallback to browser SpeechSynthesis and instant restart on re-click.
   */
  async function speakWithEngine(text, options = {}) {
    const cleanText = normalizeSpeechText(text);
    if (!cleanText) return;

    const savedCfg = getSavedTtsConfig();
    const provider = options.provider || savedCfg.provider || 'browser';
    const voicePreset = options.voicePreset || savedCfg.voicePreset || 'browser-auto';
    const apiKey =
      options.apiKey !== undefined ? options.apiKey : savedCfg.apiKey || '';
    const elevenLabsVoiceId =
      options.elevenLabsVoiceId !== undefined
        ? options.elevenLabsVoiceId
        : savedCfg.elevenLabsVoiceId || '';
    const rate = options.rate || 1.0;
    const btnEl = options.btnEl || null;

    const wasActive = stop();
    const myToken = playToken;

    if (btnEl) {
      currentBtn = btnEl;
      btnEl.classList.add('playing');
    }

    if (typeof options.onStart === 'function') {
      options.onStart();
    }

    const mergedOpts = {
      ...options,
      _rawText: cleanText,
      provider,
      voicePreset,
      apiKey,
      elevenLabsVoiceId,
      rate,
      btnEl
    };

    const useExternal =
      (provider === 'openai' || provider === 'elevenlabs') && Boolean(String(apiKey).trim());

    if (!useExternal) {
      if (
        (provider === 'openai' || provider === 'elevenlabs') &&
        typeof options.onFallback === 'function'
      ) {
        options.onFallback('TTS API 키가 없어 브라우저 기본 음성으로 재생합니다.');
      }
      speakWithBrowser(cleanText, myToken, wasActive, mergedOpts);
      return;
    }

    const cacheKey = `${provider}|${voicePreset}|${elevenLabsVoiceId}|${
      provider === 'openai' ? rate : 1.0
    }|${cleanText}`;

    if (externalBlobCache.has(cacheKey)) {
      playExternalBlobUrl(
        externalBlobCache.get(cacheKey),
        provider === 'openai' ? 1.0 : rate,
        myToken,
        mergedOpts
      );
      return;
    }

    const controller = new AbortController();
    currentAbortController = controller;

    try {
      const blob = await fetchExternalTtsBlob(
        provider,
        cleanText,
        mergedOpts,
        controller.signal
      );
      if (myToken !== playToken) return;
      currentAbortController = null;
      const blobUrl = cacheExternalBlobUrl(cacheKey, blob);
      playExternalBlobUrl(
        blobUrl,
        provider === 'openai' ? 1.0 : rate,
        myToken,
        mergedOpts
      );
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (myToken !== playToken) return;
      currentAbortController = null;
      if (typeof options.onFallback === 'function') {
        options.onFallback(`${err.message || '외부 TTS 오류'} · 브라우저 음성으로 폴백`);
      }
      speakWithBrowser(cleanText, myToken, false, mergedOpts);
    }
  }

  function speak(text, rate, btnEl, voiceURI, callbacks = {}) {
    const savedCfg = getSavedTtsConfig();
    return speakWithEngine(text, {
      rate: rate || 1.0,
      btnEl,
      voiceURI: voiceURI || '',
      provider: voiceURI ? 'browser' : savedCfg.provider,
      voicePreset: voiceURI ? 'browser-auto' : savedCfg.voicePreset,
      apiKey: savedCfg.apiKey,
      elevenLabsVoiceId: savedCfg.elevenLabsVoiceId,
      pitch: callbacks.pitch,
      onStart: callbacks.onStart,
      onEnd: callbacks.onEnd,
      onFallback: callbacks.onFallback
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
    VOICE_PRESETS,
    getVoicePresets,
    findPresetById,
    getEnglishVoices,
    speakWithEngine,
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
