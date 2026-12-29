/**
 * Speaking & Shadowing Studio
 * - Movie/dialogue DB loader (data/movie_sample.json + JSON/CSV upload + local ffmpeg audio clip mapping)
 * - Sound Link (소리 고리) chunk & rule rendering
 * - Contextual key expressions (1~2 per line) linked with existing expressions DB
 * - In-memory MediaRecorder shadowing (URL.createObjectURL only, never persisted to server/sheet)
 * - Completion state synced via VloglishStorage.recordShadowingCompletion
 */
(function () {
  const MOVIE_DB_STORAGE_KEY = 'vloglish_movie_dialogue_db_v1';

  const FALLBACK_SAMPLE_LINES = [
    {
      id: 'mov-001',
      movieTitle: 'The Intern (인턴)',
      scene: '오피스 첫 출근 · 커피 머신 앞 대화',
      startSec: 0,
      endSec: 4.2,
      audioUrl: '',
      en: "I just wanted to check in and see how you're holding up.",
      ko: '그냥 잘 지내고 있는지 안부 좀 확인하려고 왔어요.',
      soundLinks: [
        { chunk: 'I just wanted to', linkKo: '아이 저스트 워니투', rule: '탈락·연음 (t 약화)' },
        { chunk: 'check in and', linkKo: '체키낸', rule: '연음·자음탈락' },
        { chunk: "see how you're", linkKo: '씨 하우여', rule: "약화 (you're)" },
        { chunk: 'holding up', linkKo: '홀딩업', rule: '연음' }
      ],
      expressions: [
        {
          expression: 'check in',
          meaning: '안부를 확인하다, 상황을 체크하다',
          contextNote: '상대방이 바쁘거나 힘든 시기를 보낼 때 가볍게 안부를 묻는 오피스·일상 단골 표현'
        },
        {
          expression: 'hold up',
          meaning: '(어려운 상황에서) 잘 버티다, 잘 지내다',
          contextNote: 'How are you holding up? 형태로 힘든 일 후 컨디션을 물을 때 자주 쓰임'
        }
      ]
    }
  ];

  const state = {
    lines: [],
    selectedMovie: 'all',
    currentIndex: 0,
    rate: 1.0,
    showKo: true,
    isLooping: false,
    isPlayingNative: false,
    isPlayingMine: false,
    isRecording: false,
    localAudioMap: new Map(), // filename(lowercase) -> objectUrl
    recordingsMap: new Map()  // lineId -> { url, mimeType, createdAt }
  };

  let deps = {
    getAllExpressions: () => window.VLOGLISH_EXPRESSIONS || [],
    showToast: (msg) => console.log(msg),
    onProgressChange: () => {}
  };

  let nativeAudio = null;
  let myAudio = null;
  let segmentWatcher = null;
  let loopTimer = null;
  let mediaRecorder = null;
  let mediaStream = null;
  let recordedChunks = [];
  let playSessionToken = 0;

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatSec(sec) {
    const n = Number(sec);
    if (!Number.isFinite(n) || n < 0) return '0:00';
    const mins = Math.floor(n / 60);
    const secs = Math.floor(n % 60);
    const tenths = Math.round((n - Math.floor(n)) * 10);
    const base = `${mins}:${String(secs).padStart(2, '0')}`;
    return tenths > 0 && tenths < 10 ? `${base}.${tenths}` : base;
  }

  function parseSoundLinksField(raw) {
    if (Array.isArray(raw)) {
      return raw
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const chunk = String(item.chunk || '').trim();
          if (!chunk) return null;
          return {
            chunk,
            linkKo: String(item.linkKo || item.ko || '').trim(),
            rule: String(item.rule || '연음').trim()
          };
        })
        .filter(Boolean);
    }
    const text = String(raw || '').trim();
    if (!text) return [];
    if (text.startsWith('[')) {
      try {
        return parseSoundLinksField(JSON.parse(text));
      } catch {
        // fall through to shorthand parser
      }
    }
    // Shorthand CSV format: "Did you=>디쥬[구개음화]; look over=>루코버[연음]"
    return text
      .split(/\s*;\s*|\n+/)
      .map((part) => {
        const p = part.trim();
        if (!p) return null;
        const m = p.match(/^(.+?)\s*=>\s*(.+?)(?:\s*\[([^\]]+)\])?$/);
        if (m) {
          return {
            chunk: m[1].trim(),
            linkKo: m[2].trim(),
            rule: (m[3] || '연음').trim()
          };
        }
        return { chunk: p, linkKo: '', rule: '연음' };
      })
      .filter(Boolean);
  }

  function parseExpressionsField(raw) {
    if (Array.isArray(raw)) {
      return raw
        .map((item) => {
          if (typeof item === 'string') {
            const s = item.trim();
            return s ? { expression: s, meaning: '', contextNote: '' } : null;
          }
          if (item && typeof item === 'object') {
            const expr = String(item.expression || item.word || item.id || '').trim();
            if (!expr) return null;
            return {
              expression: expr,
              meaning: String(item.meaning || '').trim(),
              contextNote: String(item.contextNote || item.note || '').trim()
            };
          }
          return null;
        })
        .filter(Boolean)
        .slice(0, 3);
    }
    const text = String(raw || '').trim();
    if (!text) return [];
    if (text.startsWith('[')) {
      try {
        return parseExpressionsField(JSON.parse(text));
      } catch {
        // fall through
      }
    }
    return text
      .split(/\s*[;,]\s*/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((expression) => ({ expression, meaning: '', contextNote: '' }))
      .slice(0, 3);
  }

  function normalizeMovieLine(raw, idx = 0) {
    if (!raw || typeof raw !== 'object') return null;
    const en = String(raw.en || raw.sentence || raw.text || '').trim();
    if (!en) return null;
    const startSec = Number(raw.startSec);
    const endSec = Number(raw.endSec);
    return {
      id: String(raw.id || `mov-${String(idx + 1).padStart(3, '0')}`).trim(),
      movieTitle: String(raw.movieTitle || raw.movie || raw.title || '기타 영화/영상').trim(),
      scene: String(raw.scene || raw.context || '대사 클립').trim(),
      startSec: Number.isFinite(startSec) && startSec >= 0 ? startSec : 0,
      endSec: Number.isFinite(endSec) && endSec > 0 ? endSec : 0,
      audioUrl: String(raw.audioUrl || raw.audio || raw.clip || '').trim(),
      en,
      ko: String(raw.ko || raw.translation || '').trim(),
      soundLinks: parseSoundLinksField(raw.soundLinks),
      expressions: parseExpressionsField(raw.expressions)
    };
  }

  function saveMovieDbToLocal(lines) {
    try {
      localStorage.setItem(MOVIE_DB_STORAGE_KEY, JSON.stringify(lines));
    } catch {
      // ignore quota errors
    }
  }

  function loadMovieDbFromLocal() {
    try {
      const raw = localStorage.getItem(MOVIE_DB_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed) || !parsed.length) return null;
      return parsed.map(normalizeMovieLine).filter(Boolean);
    } catch {
      return null;
    }
  }

  async function fetchSampleMovieDb() {
    try {
      const res = await fetch('./data/movie_sample.json', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const arr = Array.isArray(json) ? json : Array.isArray(json.lines) ? json.lines : [];
      const normalized = arr.map(normalizeMovieLine).filter(Boolean);
      return normalized.length ? normalized : FALLBACK_SAMPLE_LINES;
    } catch {
      return FALLBACK_SAMPLE_LINES;
    }
  }

  function getFilteredLines() {
    if (state.selectedMovie === 'all') return state.lines;
    return state.lines.filter((line) => line.movieTitle === state.selectedMovie);
  }

  function getCurrentLine() {
    const filtered = getFilteredLines();
    if (!filtered.length) return null;
    const idx = Math.max(0, Math.min(state.currentIndex, filtered.length - 1));
    state.currentIndex = idx;
    return filtered[idx];
  }

  function resolveAudioUrl(rawAudioUrl) {
    const raw = String(rawAudioUrl || '').trim();
    if (!raw) return '';
    const baseName = raw.split(/[\\/]/).pop().toLowerCase();
    if (state.localAudioMap.has(raw.toLowerCase())) {
      return state.localAudioMap.get(raw.toLowerCase());
    }
    if (baseName && state.localAudioMap.has(baseName)) {
      return state.localAudioMap.get(baseName);
    }
    return raw;
  }

  function getRuleBadgeClass(ruleText) {
    const r = String(ruleText || '');
    if (/약화|축약/.test(r)) return 'is-weak';
    if (/묵음|탈락/.test(r)) return 'is-silent';
    if (/구개음화|탄설음|플랩/.test(r)) return 'is-flap';
    return 'is-link';
  }

  function stopNativePlayback({ keepLoop = false } = {}) {
    playSessionToken += 1;
    if (loopTimer && !keepLoop) {
      clearTimeout(loopTimer);
      loopTimer = null;
    }
    if (segmentWatcher) {
      clearInterval(segmentWatcher);
      segmentWatcher = null;
    }
    if (nativeAudio) {
      nativeAudio.pause();
      nativeAudio.onended = null;
      nativeAudio.onerror = null;
      nativeAudio = null;
    }
    if (window.VloglishTTS && typeof window.VloglishTTS.stop === 'function') {
      window.VloglishTTS.stop();
    }
    state.isPlayingNative = false;
    if (!keepLoop) state.isLooping = false;
    updateTransportButtons();
  }

  function stopMyPlayback() {
    if (myAudio) {
      myAudio.pause();
      myAudio.onended = null;
      myAudio = null;
    }
    state.isPlayingMine = false;
    updateTransportButtons();
  }

  function stopAllAudio({ keepLoop = false } = {}) {
    stopNativePlayback({ keepLoop });
    stopMyPlayback();
  }

  function playLineWithTtsFallback(line, token) {
    if (token !== playSessionToken) return;
    if (!window.VloglishTTS || typeof window.VloglishTTS.speak !== 'function') {
      state.isPlayingNative = false;
      updateTransportButtons();
      return;
    }
    state.isPlayingNative = true;
    updateTransportButtons();
    window.VloglishTTS.speak(line.en, state.rate, null, '', {
      onFallback: (msg) => deps.showToast(msg, 3200),
      onEnd: () => {
        if (token !== playSessionToken) return;
        state.isPlayingNative = false;
        updateTransportButtons();
        if (state.isLooping) {
          loopTimer = setTimeout(() => {
            if (state.isLooping && token === playSessionToken) {
              playCurrentNative();
            }
          }, 1100);
        }
      }
    });
  }

  function playCurrentNative() {
    const line = getCurrentLine();
    if (!line) return;

    stopMyPlayback();
    const keepLoop = state.isLooping;
    stopNativePlayback({ keepLoop });
    const myToken = playSessionToken;

    const resolvedUrl = resolveAudioUrl(line.audioUrl);
    if (!resolvedUrl) {
      playLineWithTtsFallback(line, myToken);
      return;
    }

    const audio = new Audio(resolvedUrl);
    audio.playbackRate = state.rate;
    nativeAudio = audio;
    state.isPlayingNative = true;
    updateTransportButtons();

    const finishClip = () => {
      if (myToken !== playSessionToken) return;
      if (segmentWatcher) {
        clearInterval(segmentWatcher);
        segmentWatcher = null;
      }
      state.isPlayingNative = false;
      updateTransportButtons();
      if (state.isLooping) {
        loopTimer = setTimeout(() => {
          if (state.isLooping && myToken === playSessionToken) {
            playCurrentNative();
          }
        }, 1100);
      }
    };

    audio.addEventListener('loadedmetadata', () => {
      if (myToken !== playSessionToken) return;
      const hasSegment =
        line.endSec > line.startSec &&
        Number.isFinite(audio.duration) &&
        audio.duration > line.endSec + 0.35;

      if (hasSegment && line.startSec > 0) {
        audio.currentTime = line.startSec;
      }
      if (hasSegment) {
        segmentWatcher = setInterval(() => {
          if (myToken !== playSessionToken || !nativeAudio) return;
          if (audio.currentTime >= line.endSec) {
            audio.pause();
            finishClip();
          }
        }, 80);
      }
    });

    audio.onended = finishClip;
    audio.onerror = () => {
      if (myToken !== playSessionToken) return;
      nativeAudio = null;
      deps.showToast('오디오 클립을 불러오지 못해 TTS 음성으로 재생합니다.');
      playLineWithTtsFallback(line, myToken);
    };

    audio.play().catch(() => {
      if (myToken !== playSessionToken) return;
      nativeAudio = null;
      playLineWithTtsFallback(line, myToken);
    });
  }

  async function toggleRecording() {
    const line = getCurrentLine();
    if (!line) return;

    if (state.isRecording && mediaRecorder) {
      mediaRecorder.stop();
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      deps.showToast('이 브라우저는 마이크 녹음을 지원하지 않습니다.');
      return;
    }

    stopAllAudio();

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordedChunks = [];
      mediaRecorder = new MediaRecorder(mediaStream);

      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) recordedChunks.push(e.data);
      };

      mediaRecorder.onstop = () => {
        if (mediaStream) {
          mediaStream.getTracks().forEach((t) => t.stop());
          mediaStream = null;
        }
        state.isRecording = false;

        if (recordedChunks.length) {
          const prev = state.recordingsMap.get(line.id);
          if (prev && prev.url) URL.revokeObjectURL(prev.url);
          const blob = new Blob(recordedChunks, {
            type: (mediaRecorder && mediaRecorder.mimeType) || 'audio/webm'
          });
          const objectUrl = URL.createObjectURL(blob);
          state.recordingsMap.set(line.id, {
            url: objectUrl,
            createdAt: Date.now()
          });
          deps.showToast('내 녹음이 브라우저 메모리에 저장되었어요! 이제 들어보세요.');
        }
        mediaRecorder = null;
        renderActiveCard();
      };

      state.isRecording = true;
      mediaRecorder.start();
      updateTransportButtons();
      deps.showToast('🎙️ 녹음 중... 대사를 따라 말한 뒤 정지 버튼을 누르세요.');
    } catch (err) {
      state.isRecording = false;
      updateTransportButtons();
      deps.showToast(`마이크 권한을 허용해 주세요 (${err.message || '접근 거부'})`);
    }
  }

  function playMyRecording() {
    const line = getCurrentLine();
    if (!line) return;
    const rec = state.recordingsMap.get(line.id);
    if (!rec || !rec.url) {
      deps.showToast('먼저 녹음하기 버튼으로 내 발음을 녹음해 주세요.');
      return;
    }

    if (state.isPlayingMine) {
      stopMyPlayback();
      return;
    }

    stopNativePlayback();
    const audio = new Audio(rec.url);
    myAudio = audio;
    state.isPlayingMine = true;
    updateTransportButtons();

    audio.onended = () => {
      state.isPlayingMine = false;
      myAudio = null;
      updateTransportButtons();
    };
    audio.onerror = () => {
      state.isPlayingMine = false;
      myAudio = null;
      updateTransportButtons();
      deps.showToast('녹음 재생 중 오류가 발생했습니다.');
    };
    audio.play().catch(() => {
      state.isPlayingMine = false;
      myAudio = null;
      updateTransportButtons();
    });
  }

  function updateTransportButtons() {
    const playNativeBtn = document.getElementById('shadowPlayNativeBtn');
    const loopBtn = document.getElementById('shadowLoopBtn');
    const recordBtn = document.getElementById('shadowRecordBtn');
    const playMineBtn = document.getElementById('shadowPlayMineBtn');
    const line = getCurrentLine();
    const hasRec = Boolean(line && state.recordingsMap.has(line.id));

    if (playNativeBtn) {
      playNativeBtn.classList.toggle('playing', state.isPlayingNative);
      playNativeBtn.textContent = state.isPlayingNative
        ? '⏹️ 클립 정지'
        : '🔊 원어민 클립 다시 듣기';
    }
    if (loopBtn) {
      loopBtn.classList.toggle('active', state.isLooping);
      loopBtn.setAttribute('aria-pressed', state.isLooping ? 'true' : 'false');
      loopBtn.textContent = state.isLooping ? '🔁 구간 반복 중' : '🔁 구간 반복(루프)';
    }
    if (recordBtn) {
      recordBtn.classList.toggle('recording', state.isRecording);
      recordBtn.textContent = state.isRecording ? '⏹️ 녹음 정지' : '🎙️ 녹음 시작';
    }
    if (playMineBtn) {
      playMineBtn.disabled = !hasRec || state.isRecording;
      playMineBtn.classList.toggle('playing', state.isPlayingMine);
      playMineBtn.textContent = state.isPlayingMine ? '⏹️ 내 녹음 정지' : '🎧 내 녹음 듣기';
    }
  }

  function resolveExpressionDetails(exprItem) {
    const all = deps.getAllExpressions() || [];
    const target = String(exprItem.expression || '').trim().toLowerCase();
    const found = all.find(
      (e) =>
        String(e.id || '').toLowerCase() === target ||
        String(e.expression || '').trim().toLowerCase() === target
    );
    if (found) {
      return {
        id: found.id,
        expression: found.expression,
        ipa: found.ipa || '',
        meaning: exprItem.meaning || found.meaning || '',
        contextNote: exprItem.contextNote || found.contextDesc || ''
      };
    }
    return {
      id: '',
      expression: exprItem.expression,
      ipa: '',
      meaning: exprItem.meaning || '',
      contextNote: exprItem.contextNote || ''
    };
  }

  function renderMovieFilterAndList() {
    const selectEl = document.getElementById('shadowMovieFilter');
    const listEl = document.getElementById('shadowLineList');
    const progressEl = document.getElementById('shadowProgressBadge');
    const saved = window.VloglishStorage ? window.VloglishStorage.loadState() : {};
    const completedSet = new Set(Array.isArray(saved.shadowCompletedIds) ? saved.shadowCompletedIds : []);

    if (progressEl) {
      const doneCount = state.lines.filter((l) => completedSet.has(l.id)).length;
      progressEl.textContent = `🎙️ ${doneCount}/${state.lines.length} 쉐도잉 완료`;
    }

    if (selectEl) {
      const movies = Array.from(new Set(state.lines.map((l) => l.movieTitle)));
      selectEl.innerHTML = [
        `<option value="all">전체 작품 (${state.lines.length}문장)</option>`,
        ...movies.map((m) => {
          const cnt = state.lines.filter((l) => l.movieTitle === m).length;
          return `<option value="${escapeHtml(m)}"${state.selectedMovie === m ? ' selected' : ''}>${escapeHtml(m)} (${cnt})</option>`;
        })
      ].join('');
    }

    if (listEl) {
      const filtered = getFilteredLines();
      listEl.innerHTML = filtered
        .map((line, idx) => {
          const isActive = idx === state.currentIndex;
          const isDone = completedSet.has(line.id);
          const hasClip = Boolean(resolveAudioUrl(line.audioUrl));
          return `
            <button type="button" class="shadow-line-item${isActive ? ' active' : ''}${isDone ? ' done' : ''}" data-shadow-idx="${idx}">
              <span class="shadow-item-num">${isDone ? '✅' : idx + 1}</span>
              <span class="shadow-item-body">
                <span class="shadow-item-en">${escapeHtml(line.en)}</span>
                <span class="shadow-item-meta">${escapeHtml(line.movieTitle)} · ${escapeHtml(line.scene)}${hasClip ? ' · 🎵 클립' : ' · 🗣️ TTS'}</span>
              </span>
            </button>
          `;
        })
        .join('');

      listEl.querySelectorAll('[data-shadow-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          stopAllAudio();
          state.currentIndex = Number(btn.dataset.shadowIdx) || 0;
          renderAll();
        });
      });
    }
  }

  function renderActiveCard() {
    const cardEl = document.getElementById('shadowActiveCard');
    if (!cardEl) return;

    const filtered = getFilteredLines();
    const line = getCurrentLine();
    if (!line) {
      cardEl.innerHTML = `<p style="color:var(--muted);text-align:center;padding:32px 12px;">불러온 영화/대사 데이터가 없습니다. 샘플을 불러오거나 JSON/CSV 파일을 업로드해 주세요.</p>`;
      return;
    }

    const saved = window.VloglishStorage ? window.VloglishStorage.loadState() : {};
    const completedSet = new Set(Array.isArray(saved.shadowCompletedIds) ? saved.shadowCompletedIds : []);
    const isDone = completedSet.has(line.id);
    const resolvedClip = resolveAudioUrl(line.audioUrl);
    const hasRec = state.recordingsMap.has(line.id);
    const timeRange =
      line.endSec > line.startSec
        ? `${formatSec(line.startSec)} ~ ${formatSec(line.endSec)}`
        : line.startSec > 0
        ? `${formatSec(line.startSec)}~`
        : '';

    const soundLinksHtml = line.soundLinks.length
      ? line.soundLinks
          .map(
            (sl, idx) => `
              <button type="button" class="sound-link-chip ${getRuleBadgeClass(sl.rule)}" data-sl-chunk="${escapeHtml(sl.chunk)}" data-sl-idx="${idx}" title="클릭해 소리 덩어리만 듣기">
                <span class="sl-rule-tag">${escapeHtml(sl.rule || '연음')}</span>
                <span class="sl-chunk-en">${escapeHtml(sl.chunk)}</span>
                ${sl.linkKo ? `<span class="sl-chunk-ko">${escapeHtml(sl.linkKo)}</span>` : ''}
              </button>
            `
          )
          .join('')
      : `<span class="sl-empty-hint">등록된 소리 고리가 없습니다. JSON/CSV의 <code>soundLinks</code>에 연음 덩어리를 추가해 보세요.</span>`;

    const exprHtml = line.expressions.length
      ? line.expressions
          .map((item) => {
            const info = resolveExpressionDetails(item);
            return `
              <div class="shadow-expr-item">
                <div class="shadow-expr-top">
                  <strong class="shadow-expr-word">${escapeHtml(info.expression)}</strong>
                  ${info.ipa ? `<span class="expr-ipa">${escapeHtml(info.ipa)}</span>` : ''}
                  ${info.meaning ? `<span class="shadow-expr-meaning">${escapeHtml(info.meaning)}</span>` : ''}
                </div>
                ${info.contextNote ? `<p class="shadow-expr-note">${escapeHtml(info.contextNote)}</p>` : ''}
              </div>
            `;
          })
          .join('')
      : `<p class="sl-empty-hint">연결된 핵심 표현이 없습니다.</p>`;

    cardEl.innerHTML = `
      <div class="shadow-card-meta">
        <div class="meta-left">
          <span class="no-badge">${state.currentIndex + 1} / ${filtered.length}</span>
          <span class="context-tag">🎬 ${escapeHtml(line.movieTitle)}</span>
          <span class="shadow-scene-pill">${escapeHtml(line.scene)}</span>
          ${timeRange ? `<span class="shadow-time-pill">⏱️ ${escapeHtml(timeRange)}</span>` : ''}
          <span class="shadow-source-pill ${resolvedClip ? 'is-clip' : 'is-tts'}">${
            resolvedClip ? '🎵 오디오 클립 연결됨' : '🗣️ TTS 폴백 재생'
          }</span>
        </div>
        <button type="button" class="shadow-done-btn${isDone ? ' active' : ''}" id="shadowToggleDoneBtn">
          ${isDone ? '✅ 쉐도잉 완료' : '☑️ 완료 체크'}
        </button>
      </div>

      <div class="shadow-dialogue-box">
        <div class="shadow-en-line">${escapeHtml(line.en)}</div>
        <div class="shadow-ko-row">
          <button type="button" class="btn-secondary btn-compact" id="shadowToggleKoBtn">
            ${state.showKo ? '🙈 해석 숨기기' : '👀 해석 보기'}
          </button>
          ${state.showKo && line.ko ? `<span class="shadow-ko-line">${escapeHtml(line.ko)}</span>` : ''}
        </div>
      </div>

      <div class="shadow-soundlinks-section">
        <div class="shadow-subhead">
          <h5>🔗 소리 고리 (Sound Links · 붙는 소리 덩어리)</h5>
          <span class="shadow-subhint">덩어리를 클릭하면 해당 연음 구간만 먼저 들어볼 수 있어요</span>
        </div>
        <div class="sound-links-grid">${soundLinksHtml}</div>
      </div>

      <div class="shadow-expressions-section">
        <div class="shadow-subhead">
          <h5>💡 대사 속 핵심 표현</h5>
        </div>
        <div class="shadow-expr-list">${exprHtml}</div>
      </div>

      <div class="shadow-controls-bar">
        <div class="shadow-transport-group">
          <button type="button" class="btn-primary" id="shadowPlayNativeBtn">🔊 원어민 클립 다시 듣기</button>
          <button type="button" class="btn-secondary" id="shadowLoopBtn" aria-pressed="false">🔁 구간 반복(루프)</button>
          <select id="shadowRateSelect" class="ra-select" aria-label="쉐도잉 재생 속도">
            <option value="0.75"${state.rate === 0.75 ? ' selected' : ''}>🐢 0.75x</option>
            <option value="0.9"${state.rate === 0.9 ? ' selected' : ''}>🙂 0.9x</option>
            <option value="1.0"${state.rate === 1.0 ? ' selected' : ''}>🔊 1.0x</option>
          </select>
        </div>

        <div class="shadow-record-group">
          <button type="button" class="btn-secondary shadow-rec-btn" id="shadowRecordBtn">🎙️ 녹음 시작</button>
          <button type="button" class="btn-secondary" id="shadowPlayMineBtn" ${hasRec ? '' : 'disabled'}>🎧 내 녹음 듣기</button>
          ${hasRec ? '<span class="shadow-mem-badge">메모리 보관 중</span>' : ''}
        </div>
      </div>

      <div class="shadow-nav-footer">
        <button type="button" class="btn-secondary btn-compact" id="shadowPrevBtn" ${state.currentIndex <= 0 ? 'disabled' : ''}>← 이전 대사</button>
        <button type="button" class="btn-secondary btn-compact" id="shadowNextBtn" ${state.currentIndex >= filtered.length - 1 ? 'disabled' : ''}>다음 대사 →</button>
      </div>
    `;

    // Wire card events
    cardEl.querySelectorAll('[data-sl-chunk]').forEach((btn) => {
      btn.addEventListener('click', () => {
        stopAllAudio();
        if (window.VloglishTTS && typeof window.VloglishTTS.speak === 'function') {
          window.VloglishTTS.speak(btn.dataset.slChunk, Math.min(state.rate, 0.9), btn);
        }
      });
    });

    const toggleKoBtn = document.getElementById('shadowToggleKoBtn');
    if (toggleKoBtn) {
      toggleKoBtn.addEventListener('click', () => {
        state.showKo = !state.showKo;
        renderActiveCard();
      });
    }

    const doneBtn = document.getElementById('shadowToggleDoneBtn');
    if (doneBtn) {
      doneBtn.addEventListener('click', () => {
        if (!window.VloglishStorage) return;
        window.VloglishStorage.recordShadowingCompletion(line.id, !isDone);
        deps.onProgressChange();
        renderAll();
        deps.showToast(!isDone ? '✅ 쉐도잉 완료로 기록되어 동기화되었어요!' : '완료 표시를 해제했어요.');
      });
    }

    const playNativeBtn = document.getElementById('shadowPlayNativeBtn');
    if (playNativeBtn) {
      playNativeBtn.addEventListener('click', () => {
        playCurrentNative();
      });
    }

    const loopBtn = document.getElementById('shadowLoopBtn');
    if (loopBtn) {
      loopBtn.addEventListener('click', () => {
        state.isLooping = !state.isLooping;
        if (state.isLooping && !state.isPlayingNative) {
          playCurrentNative();
        } else if (!state.isLooping && loopTimer) {
          clearTimeout(loopTimer);
          loopTimer = null;
        }
        updateTransportButtons();
      });
    }

    const rateSelect = document.getElementById('shadowRateSelect');
    if (rateSelect) {
      rateSelect.addEventListener('change', (e) => {
        state.rate = Number(e.target.value) || 1.0;
        if (nativeAudio) nativeAudio.playbackRate = state.rate;
      });
    }

    const recordBtn = document.getElementById('shadowRecordBtn');
    if (recordBtn) {
      recordBtn.addEventListener('click', toggleRecording);
    }

    const playMineBtn = document.getElementById('shadowPlayMineBtn');
    if (playMineBtn) {
      playMineBtn.addEventListener('click', playMyRecording);
    }

    const prevBtn = document.getElementById('shadowPrevBtn');
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (state.currentIndex > 0) {
          stopAllAudio();
          state.currentIndex -= 1;
          renderAll();
        }
      });
    }

    const nextBtn = document.getElementById('shadowNextBtn');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (state.currentIndex < filtered.length - 1) {
          stopAllAudio();
          state.currentIndex += 1;
          renderAll();
        }
      });
    }

    updateTransportButtons();
  }

  function renderAll() {
    renderMovieFilterAndList();
    renderActiveCard();
  }

  function parseCsvFallback(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    const s = String(text || '').replace(/^\uFEFF/, '');
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inQuotes) {
        if (ch === '"' && s[i + 1] === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && s[i + 1] === '\n') i++;
        row.push(field);
        if (row.some((c) => c.trim() !== '')) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
    row.push(field);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    if (rows.length < 2) return [];
    const headers = rows[0].map((h) => h.trim());
    return rows.slice(1).map((cols) => {
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = cols[idx] !== undefined ? cols[idx] : '';
      });
      return obj;
    });
  }

  async function handleDbFileUpload(file) {
    if (!file) return;
    const name = file.name.toLowerCase();
    let rawRows = [];

    try {
      if (name.endsWith('.json')) {
        const text = await file.text();
        const parsed = JSON.parse(text);
        rawRows = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed.lines)
          ? parsed.lines
          : Array.isArray(parsed.data)
          ? parsed.data
          : [];
      } else if (name.endsWith('.csv') || name.endsWith('.xlsx') || name.endsWith('.xls')) {
        if (window.XLSX && (name.endsWith('.xlsx') || name.endsWith('.xls'))) {
          const buf = await file.arrayBuffer();
          const wb = window.XLSX.read(buf, { type: 'array' });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          rawRows = window.XLSX.utils.sheet_to_json(sheet, { defval: '' });
        } else {
          const text = await file.text();
          rawRows = parseCsvFallback(text);
        }
      } else {
        deps.showToast('JSON, CSV 또는 엑셀(.xlsx) 파일을 선택해 주세요.');
        return;
      }

      const normalized = rawRows.map(normalizeMovieLine).filter(Boolean);
      if (!normalized.length) {
        deps.showToast('유효한 대사(en) 레코드를 찾지 못했어요. 필드명을 확인해 주세요.');
        return;
      }

      stopAllAudio();
      state.lines = normalized;
      state.selectedMovie = 'all';
      state.currentIndex = 0;
      saveMovieDbToLocal(normalized);
      renderAll();
      deps.showToast(`🎬 ${normalized.length}개의 영화 대사 클립을 불러왔어요!`);
    } catch (err) {
      deps.showToast(`파일 불러오기 실패: ${err.message || '형식 오류'}`);
    }
  }

  function handleAudioFilesUpload(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    files.forEach((file) => {
      const key = file.name.toLowerCase();
      if (state.localAudioMap.has(key)) {
        URL.revokeObjectURL(state.localAudioMap.get(key));
      }
      state.localAudioMap.set(key, URL.createObjectURL(file));
    });
    renderAll();
    deps.showToast(`🎵 로컬 오디오 클립 ${files.length}개를 메모리에 연결했어요!`);
  }

  function downloadMovieCsvTemplate() {
    const headers = [
      'id',
      'movieTitle',
      'scene',
      'startSec',
      'endSec',
      'audioUrl',
      'en',
      'ko',
      'soundLinks',
      'expressions'
    ];
    const sampleRow = [
      'mov-101',
      'The Intern (인턴)',
      '오피스 대화',
      '0',
      '4.2',
      'mov-101.mp3',
      "I just wanted to check in and see how you're holding up.",
      '잘 지내고 있는지 안부 확인하려고 왔어요.',
      'I just wanted to=>아이 저스트 워니투[연음]; check in and=>체키낸[연음·탈락]',
      'check in; hold up'
    ];
    const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
    const csv = '\uFEFF' + [headers.map(esc).join(','), sampleRow.map(esc).join(',')].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'movie_shadowing_template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function init(options = {}) {
    deps = { ...deps, ...options };

    const localLines = loadMovieDbFromLocal();
    state.lines = localLines || (await fetchSampleMovieDb());

    const movieFilter = document.getElementById('shadowMovieFilter');
    if (movieFilter) {
      movieFilter.addEventListener('change', (e) => {
        stopAllAudio();
        state.selectedMovie = e.target.value || 'all';
        state.currentIndex = 0;
        renderAll();
      });
    }

    const uploadDbBtn = document.getElementById('shadowUploadDbBtn');
    const dbFileInput = document.getElementById('shadowDbFileInput');
    if (uploadDbBtn && dbFileInput) {
      uploadDbBtn.addEventListener('click', () => dbFileInput.click());
      dbFileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          handleDbFileUpload(e.target.files[0]);
          e.target.value = '';
        }
      });
    }

    const uploadAudioBtn = document.getElementById('shadowUploadAudioBtn');
    const audioFilesInput = document.getElementById('shadowAudioFilesInput');
    if (uploadAudioBtn && audioFilesInput) {
      uploadAudioBtn.addEventListener('click', () => audioFilesInput.click());
      audioFilesInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length) {
          handleAudioFilesUpload(e.target.files);
          e.target.value = '';
        }
      });
    }

    const templateBtn = document.getElementById('shadowTemplateBtn');
    if (templateBtn) {
      templateBtn.addEventListener('click', downloadMovieCsvTemplate);
    }

    const resetSampleBtn = document.getElementById('shadowResetSampleBtn');
    if (resetSampleBtn) {
      resetSampleBtn.addEventListener('click', async () => {
        stopAllAudio();
        localStorage.removeItem(MOVIE_DB_STORAGE_KEY);
        state.lines = await fetchSampleMovieDb();
        state.selectedMovie = 'all';
        state.currentIndex = 0;
        renderAll();
        deps.showToast('기본 영화 대사 샘플(data/movie_sample.json)로 복원했어요.');
      });
    }

    renderAll();
  }

  window.ShadowingStudio = {
    init,
    renderAll,
    stopAllAudio
  };
})();
