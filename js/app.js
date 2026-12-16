/**
 * Vloglish Daily Studio - Main Application Controller
 */
(function () {
  const expressions = window.VLOGLISH_EXPRESSIONS || [];
  const Storage = window.VloglishStorage;
  const TTS = window.VloglishTTS;
  const Evaluator = window.VloglishEvaluator;
  const Review = window.VloglishReview;
  let reviewController = null;

  const state = {
    selectedLevel: 'all', // 'beginner' | 'intermediate' | 'all'
    currentQuiz: [],      // 5 expression items
    promptIndex: 0,       // 0 = primary, 1 = alt (응용 연습)
    answers: ['', '', '', '', ''],
    results: null,        // evaluation results array
    evalMode: 'builtin',
    view: 'quiz'          // 'quiz' | 'feedback'
  };

  // DOM Elements
  const el = {
    userProfileForm: document.getElementById('userProfileForm'),
    userNameInput: document.getElementById('userNameInput'),
    savedUsersList: document.getElementById('savedUsersList'),
    saveUserBtn: document.getElementById('saveUserBtn'),
    loadUserBtn: document.getElementById('loadUserBtn'),
    streakBadge: document.getElementById('streakBadge'),
    completedBadge: document.getElementById('completedBadge'),
    bookmarkCount: document.getElementById('bookmarkCount'),
    openBookmarksBtn: document.getElementById('openBookmarksBtn'),
    openSettingsBtn: document.getElementById('openSettingsBtn'),
    levelBtns: document.querySelectorAll('.level-btn'),
    startQuizBtn: document.getElementById('startQuizBtn'),
    practiceBookmarksBtn: document.getElementById('practiceBookmarksBtn'),
    quizSection: document.getElementById('quizSection'),
    quizList: document.getElementById('quizList'),
    quizSubtitle: document.getElementById('quizSubtitle'),
    answeredCount: document.getElementById('answeredCount'),
    submitQuizBtn: document.getElementById('submitQuizBtn'),
    feedbackSection: document.getElementById('feedbackSection'),
    summaryBanner: document.getElementById('summaryBanner'),
    feedbackList: document.getElementById('feedbackList'),
    copyReadAloudBtn: document.getElementById('copyReadAloudBtn'),
    raPlayBtn: document.getElementById('raPlayBtn'),
    raPauseBtn: document.getElementById('raPauseBtn'),
    raStopBtn: document.getElementById('raStopBtn'),
    raRateSelect: document.getElementById('raRateSelect'),
    raVoiceSelect: document.getElementById('raVoiceSelect'),
    raShadowGap: document.getElementById('raShadowGap'),
    raScriptList: document.getElementById('raScriptList'),
    raProgressLabel: document.getElementById('raProgressLabel'),
    bookmarksModal: document.getElementById('bookmarksModal'),
    bookmarksBody: document.getElementById('bookmarksBody'),
    closeBookmarksBtn: document.getElementById('closeBookmarksBtn'),
    settingsModal: document.getElementById('settingsModal'),
    closeSettingsBtn: document.getElementById('closeSettingsBtn'),
    aiProviderSelect: document.getElementById('aiProviderSelect'),
    aiApiKeyInput: document.getElementById('aiApiKeyInput'),
    gsWebAppUrlInput: document.getElementById('gsWebAppUrlInput'),
    syncSheetBtn: document.getElementById('syncSheetBtn'),
    lastSyncLabel: document.getElementById('lastSyncLabel'),
    exportBackupBtn: document.getElementById('exportBackupBtn'),
    importBackupBtn: document.getElementById('importBackupBtn'),
    importBackupFile: document.getElementById('importBackupFile'),
    saveSettingsBtn: document.getElementById('saveSettingsBtn'),
    toast: document.getElementById('toast')
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      el.toast.classList.remove('show');
    }, 2400);
  }

  function updateHeaderStats() {
    const saved = Storage.loadState();
    const streak = Storage.getEffectiveStreak(saved);
    el.streakBadge.textContent = `🔥 ${streak}일 연속`;
    el.completedBadge.textContent = `✅ ${saved.completedIds.length}/${expressions.length} 완료`;
    el.bookmarkCount.textContent = saved.bookmarks.length;
    el.practiceBookmarksBtn.classList.toggle('hidden', saved.bookmarks.length === 0);
  }

  function refreshUserProfileUI() {
    if (!el.userNameInput || !el.savedUsersList) return;
    el.userNameInput.value = Storage.getActiveUser();
    el.savedUsersList.innerHTML = Storage.getSavedUserNames()
      .map((name) => `<option value="${escapeHtml(name)}"></option>`)
      .join('');
  }

  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function pickFiveExpressions(level, customPoolIds) {
    let pool = expressions;
    if (customPoolIds && customPoolIds.length > 0) {
      pool = expressions.filter((e) => customPoolIds.includes(e.id));
    } else if (level !== 'all') {
      pool = expressions.filter((e) => e.level === level);
    }

    const saved = Storage.loadState();
    const uncompleted = pool.filter((e) => !saved.completedIds.includes(e.id));
    const completed = pool.filter((e) => saved.completedIds.includes(e.id));

    const prioritized = [...shuffle(uncompleted), ...shuffle(completed)];
    return prioritized.slice(0, Math.min(5, prioritized.length));
  }

  function startNewQuiz({ customPoolIds = null, keepSame = false, scroll = true } = {}) {
    TTS.stop();
    if (keepSame && state.currentQuiz.length > 0) {
      state.promptIndex = state.promptIndex === 0 ? 1 : 0;
    } else {
      state.currentQuiz = pickFiveExpressions(state.selectedLevel, customPoolIds);
      state.promptIndex = 0;
    }
    state.answers = state.currentQuiz.map(() => '');
    state.results = null;
    state.view = 'quiz';

    renderQuiz();
    el.feedbackSection.classList.add('hidden');
    el.quizSection.classList.remove('hidden');
    if (scroll) {
      el.quizSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function updateAnsweredCounter() {
    const filled = state.answers.filter((a) => a.trim().length > 0).length;
    el.answeredCount.textContent = `${filled} / ${state.currentQuiz.length} 문항 작성됨`;
  }

  /** Split a prompt into its quoted translation target and surrounding context. */
  function formatPromptParts(promptText) {
    const match = String(promptText || '').match(/^(.*?)"([^"]+)"(.*)$/);
    if (!match) {
      return { main: promptText || '', sub: '' };
    }
    const before = match[1].trim();
    const quoted = match[2].trim();
    const after = match[3].replace(/^(이라고|라고|이라며|라며|이며|며|고)\s*/, '').trim();
    const sub = [before, after].filter(Boolean).join(' ');
    return { main: quoted, sub };
  }

  function renderQuiz() {
    const saved = Storage.loadState();
    const isAlt = state.promptIndex === 1;
    el.quizSubtitle.textContent = isAlt
      ? '응용 모드 · 같은 표현으로 새로운 상황에 도전해요!'
      : `난이도: ${
          state.selectedLevel === 'beginner'
            ? '기초'
            : state.selectedLevel === 'intermediate'
            ? '중급'
            : '전체'
        } · 원어민 브이로그 핵심 5문항`;

    el.quizList.innerHTML = state.currentQuiz
      .map((item, idx) => {
        const promptText = item.prompts[state.promptIndex] || item.prompts[0];
        const promptParts = formatPromptParts(promptText);
        const isBookmarked = saved.bookmarks.includes(item.id);
        const levelLabel = item.level === 'beginner' ? '기초' : '중급';
        return `
          <article class="quiz-card" data-index="${idx}">
            <div class="card-meta-row">
              <div class="meta-left">
                <span class="no-badge">Q${idx + 1} · NO.${escapeHtml(item.no)}</span>
                <span class="level-tag">LEVEL · ${levelLabel}</span>
                <span class="context-tag">#${escapeHtml(item.contextTag)}</span>
              </div>
              <button type="button" class="bookmark-btn ${isBookmarked ? 'active' : ''}" data-bookmark="${item.id}">
                ${isBookmarked ? '★ 북마크됨' : '☆ 북마크'}
              </button>
            </div>

            <p class="korean-prompt">“${escapeHtml(promptParts.main)}”</p>
            ${promptParts.sub ? `<p class="korean-prompt-sub">${escapeHtml(promptParts.sub)}</p>` : ''}

            <div class="hint-grid">
              <div class="hint-box">
                <span class="hint-label">💡 오늘의 핵심 표현 + 뜻</span>
                <div class="hint-value">${escapeHtml(item.expression)} <span style="font-weight:500;color:var(--muted);font-size:12.5px;">${escapeHtml(item.ipa)}</span></div>
                <div class="hint-sub">${escapeHtml(item.meaning)}</div>
              </div>
              <div class="hint-box konglish">
                <span class="hint-label">⚠️ 피해야 할 콩글리시 표현 ❌</span>
                <div class="hint-value">${escapeHtml(item.konglish)} ❌</div>
                <div class="hint-sub">직역 대신 핵심 표현을 활용해 보세요</div>
              </div>
            </div>

            <p class="context-note">🎬 브이로그 활용 맥락: ${escapeHtml(item.contextDesc)}</p>

            <div class="answer-wrap">
              <textarea
                class="answer-input"
                data-answer-idx="${idx}"
                placeholder="여기에 영어로 문장을 작성해 보세요 (예: ${escapeHtml(item.examples.casual)})"
              >${escapeHtml(state.answers[idx])}</textarea>
            </div>
          </article>
        `;
      })
      .join('');

    el.quizList.querySelectorAll('.answer-input').forEach((textarea) => {
      textarea.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.answerIdx);
        state.answers[idx] = e.target.value;
        updateAnsweredCounter();
      });

      textarea.addEventListener('focus', (e) => {
        if (window.innerWidth > 640) return;
        const card = e.target.closest('.quiz-card');
        const promptEl = card && card.querySelector('.korean-prompt');
        if (!promptEl) return;
        setTimeout(() => {
          promptEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 180);
      });
    });

    el.quizList.querySelectorAll('[data-bookmark]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.bookmark;
        const active = Storage.toggleBookmark(id);
        btn.classList.toggle('active', active);
        btn.textContent = active ? '★ 북마크됨' : '☆ 북마크';
        updateHeaderStats();
        showToast(active ? '복습 노트에 북마크했어요!' : '북마크를 해제했어요.');
      });
    });

    updateAnsweredCounter();
  }

  async function handleSubmitQuiz() {
    TTS.stop();
    el.submitQuizBtn.disabled = true;
    el.submitQuizBtn.textContent = 'AI가 문장을 분석 중이에요...';

    const saved = Storage.loadState();
    const { mode, results } = await Evaluator.evaluateQuiz(
      state.currentQuiz,
      state.answers,
      state.promptIndex,
      saved.aiConfig
    );

    state.results = results;
    state.evalMode = mode;

    // Auto-bookmark items that scored < 75 ('retry' or weak 'good')
    results.forEach((res) => {
      if (res.score < 70) {
        Storage.toggleBookmark(res.id, true);
      }
    });

    const avg = Math.round(results.reduce((acc, r) => acc + r.score, 0) / results.length);
    Storage.recordStudySession(
      state.currentQuiz.map((q) => q.id),
      avg,
      state.selectedLevel
    );

    el.submitQuizBtn.disabled = false;
    el.submitQuizBtn.textContent = 'AI 채점 및 피드백 받기 →';

    updateHeaderStats();
    renderFeedback(avg);

    el.quizSection.classList.add('hidden');
    el.feedbackSection.classList.remove('hidden');
    el.feedbackSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderFeedback(avgScore) {
    const saved = Storage.loadState();
    const streak = Storage.getEffectiveStreak(saved);
    const modeLabel =
      state.evalMode === 'gemini'
        ? 'Gemini AI 실시간 채점'
        : state.evalMode === 'openai'
        ? 'OpenAI 실시간 채점'
        : 'Vloglish 스마트 내장 채점';

    el.summaryBanner.innerHTML = `
      <div class="summary-score">
        <div class="score-circle">
          <span>${avgScore}</span>
          <small>점</small>
        </div>
        <div>
          <span class="editorial-kicker" style="margin-bottom:4px;">${escapeHtml(modeLabel)} 완료</span>
          <h3 style="font-size:20px;font-weight:800;letter-spacing:-0.02em;">오늘의 5개 표현 학습 완료! 🎉</h3>
          <p style="font-size:13.5px;color:var(--muted);">현재 <strong>${streak}일 연속</strong> 학습 중 · 오답/부족 표현은 자동으로 북마크에 저장되었어요.</p>
        </div>
      </div>
      <div class="action-group">
        <button type="button" class="btn-secondary" id="retrySameBtn">🔁 같은 표현으로 한 번 더 응용 연습하기</button>
        <button type="button" class="btn-primary" id="nextNewSetBtn">✨ 새 5개 표현 도전</button>
      </div>
    `;

    document.getElementById('retrySameBtn').addEventListener('click', () => {
      startNewQuiz({ keepSame: true });
      showToast('같은 5개 표현의 새로운 상황 문장을 준비했어요!');
    });

    document.getElementById('nextNewSetBtn').addEventListener('click', () => {
      startNewQuiz({ keepSame: false });
    });

    el.feedbackList.innerHTML = state.results
      .map((res, idx) => {
        const item = state.currentQuiz[idx];
        const isBookmarked = saved.bookmarks.includes(item.id);
        const statusText =
          res.status === 'great'
            ? '✨ 원어민 톤 완벽!'
            : res.status === 'good'
            ? '👍 조금만 다듬어봐요'
            : '📌 다시 확인해요';
        const vloglishUrl = `https://vloglish.homes/?q=${encodeURIComponent(item.expression)}`;
        const youglishUrl = `https://youglish.com/pronounce/${encodeURIComponent(item.expression)}/english`;

        return `
          <article class="feedback-card">
            <div class="card-meta-row">
              <div class="meta-left">
                <span class="no-badge">Q${idx + 1} · NO.${escapeHtml(item.no)}</span>
                <span class="status-badge ${res.status}">${statusText} (${res.score}점)</span>
                <span class="context-tag">#${escapeHtml(item.contextTag)}</span>
              </div>
              <button type="button" class="bookmark-btn ${isBookmarked ? 'active' : ''}" data-fb-bookmark="${item.id}">
                ${isBookmarked ? '★ 북마크됨' : '☆ 북마크'}
              </button>
            </div>

            <div class="expr-heading">
              <h4>${escapeHtml(item.expression)}</h4>
              <span class="expr-ipa">${escapeHtml(item.ipa)}</span>
              <span class="expr-meaning">${escapeHtml(item.meaning)}</span>
            </div>

            <div class="comparison-box">
              <div class="sentence-row user">
                <div class="sentence-content">
                  <span class="sentence-tag">✍️ 내가 작성한 문장</span>
                  <div class="sentence-text">${escapeHtml(res.userSentence)}</div>
                </div>
              </div>

              <div class="sentence-row native">
                <div class="sentence-content">
                  <span class="sentence-tag">💬 원어민 추천 ① · 자연스러운 구어체</span>
                  <div class="sentence-text">${escapeHtml(res.recommendedCasual)}</div>
                </div>
                <div class="tts-controls">
                  <button type="button" class="tts-btn" data-tts="${escapeHtml(res.recommendedCasual)}" data-rate="0.75">🐢 0.75x</button>
                  <button type="button" class="tts-btn" data-tts="${escapeHtml(res.recommendedCasual)}" data-rate="1.0">🔊 1.0x</button>
                </div>
              </div>

              <div class="sentence-row">
                <div class="sentence-content">
                  <span class="sentence-tag">📘 원어민 추천 ② · 교재 핵심 예문</span>
                  <div class="sentence-text">${escapeHtml(res.recommendedTextbook)}</div>
                </div>
                <div class="tts-controls">
                  <button type="button" class="tts-btn" data-tts="${escapeHtml(res.recommendedTextbook)}" data-rate="0.75">🐢 0.75x</button>
                  <button type="button" class="tts-btn" data-tts="${escapeHtml(res.recommendedTextbook)}" data-rate="1.0">🔊 1.0x</button>
                </div>
              </div>
            </div>

            <div class="feedback-panels">
              <div class="panel-box">
                <h5>🧠 문법·어휘·뉘앙스 맞춤 피드백</h5>
                <p>${escapeHtml(res.feedback)}</p>
              </div>
              <div class="panel-box">
                <h5>🎙️ 원어민 연음 가이드</h5>
                <span class="hangul-pron">[ ${escapeHtml(res.pronunciation.hangul)} ]</span>
                <p>${escapeHtml(res.pronunciation.tip)}</p>
              </div>
            </div>

            <div class="external-links">
              <a class="ext-link" href="${vloglishUrl}" target="_blank" rel="noopener noreferrer">🎬 Vloglish에서 실제 영상 보기 ↗</a>
              <a class="ext-link" href="${youglishUrl}" target="_blank" rel="noopener noreferrer">🎧 YouGlish에서 발음 검색 ↗</a>
            </div>
          </article>
        `;
      })
      .join('');

    // Wire TTS buttons
    el.feedbackList.querySelectorAll('[data-tts]').forEach((btn) => {
      btn.addEventListener('click', () => {
        resetReadAloudUI();
        TTS.speak(
          btn.dataset.tts,
          parseFloat(btn.dataset.rate),
          btn,
          el.raVoiceSelect.value
        );
      });
    });

    // Wire Bookmark buttons
    el.feedbackList.querySelectorAll('[data-fb-bookmark]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.fbBookmark;
        const active = Storage.toggleBookmark(id);
        btn.classList.toggle('active', active);
        btn.textContent = active ? '★ 북마크됨' : '☆ 북마크';
        updateHeaderStats();
        showToast(active ? '복습 노트에 북마크했어요!' : '북마크를 해제했어요.');
      });
    });

    // Build Interactive ReadAloud Player
    buildReadAloudPlayer();
  }

  let raLines = [];
  let raCopyText = '';

  function tokenizeWordsWithOffsets(text) {
    const tokens = [];
    const regex = /\S+/g;
    let match;
    while ((match = regex.exec(text)) !== null) {
      tokens.push({
        word: match[0],
        start: match.index,
        end: match.index + match[0].length
      });
    }
    return tokens;
  }

  function populateVoiceSelect() {
    const voices = TTS.getEnglishVoices();
    const prev = el.raVoiceSelect.value;
    if (!voices.length) return;
    el.raVoiceSelect.innerHTML = voices
      .map((v) => {
        const shortName = v.name
          .replace(/Microsoft |Google |Online \(Natural\) /g, '')
          .trim();
        return `<option value="${escapeHtml(v.voiceURI)}">${escapeHtml(shortName)} (${escapeHtml(v.lang)})</option>`;
      })
      .join('');
    if (prev && voices.some((v) => v.voiceURI === prev)) {
      el.raVoiceSelect.value = prev;
    }
  }

  function buildReadAloudPlayer() {
    populateVoiceSelect();
    raLines = [];
    const copyBlocks = [];

    state.results.forEach((res, idx) => {
      const item = state.currentQuiz[idx];
      raLines.push({
        badge: `${idx + 1}. 핵심 표현`,
        text: `${item.expression}.`,
        isHeading: true
      });
      raLines.push({
        badge: `Q${idx + 1} · 구어체`,
        text: res.recommendedCasual,
        isHeading: false
      });
      raLines.push({
        badge: `Q${idx + 1} · 교재 예문`,
        text: res.recommendedTextbook,
        isHeading: false
      });

      copyBlocks.push(
        `[${idx + 1}. ${item.expression} (${item.meaning})]\n- ${res.recommendedCasual}\n- ${res.recommendedTextbook}`
      );
    });

    raCopyText = copyBlocks.join('\n\n');

    el.raScriptList.innerHTML = raLines
      .map((line, lineIdx) => {
        const tokens = tokenizeWordsWithOffsets(line.text);
        line.tokens = tokens;
        const wordsHtml = tokens
          .map(
            (t, wIdx) =>
              `<span class="ra-word" data-line="${lineIdx}" data-word="${wIdx}">${escapeHtml(t.word)}</span>`
          )
          .join(' ');
        return `
          <div class="ra-line ${line.isHeading ? 'is-heading' : ''}" data-ra-line="${lineIdx}">
            <span class="ra-line-badge">${escapeHtml(line.badge)}</span>
            <div class="ra-line-text">${wordsHtml}</div>
            <span class="ra-status-icon">▶</span>
          </div>
        `;
      })
      .join('');

    el.raScriptList.querySelectorAll('.ra-line').forEach((row) => {
      row.addEventListener('click', () => {
        const startIdx = Number(row.dataset.raLine);
        startReadAloudFrom(startIdx);
      });
    });

    resetReadAloudUI();
  }

  function resetReadAloudUI() {
    el.raScriptList.querySelectorAll('.ra-line').forEach((row) => {
      row.classList.remove('active', 'done');
      const icon = row.querySelector('.ra-status-icon');
      if (icon) icon.textContent = '▶';
    });
    el.raScriptList.querySelectorAll('.ra-word.active').forEach((w) => {
      w.classList.remove('active');
    });
    el.raPlayBtn.textContent = '▶️ 전체 이어 듣기';
    el.raPlayBtn.classList.remove('hidden');
    el.raPauseBtn.classList.add('hidden');
    el.raPauseBtn.textContent = '⏸️ 일시정지';
    el.raStopBtn.classList.add('hidden');
    el.raProgressLabel.textContent = `총 ${raLines.length}개 문장 · 줄을 클릭하면 해당 위치부터 재생됩니다`;
  }

  function highlightWordAt(lineIdx, charIndex) {
    const line = raLines[lineIdx];
    if (!line || !line.tokens) return;
    let targetWordIdx = -1;
    for (let i = 0; i < line.tokens.length; i++) {
      const t = line.tokens[i];
      if (charIndex >= t.start && charIndex < t.end) {
        targetWordIdx = i;
        break;
      }
      if (charIndex < t.start) {
        targetWordIdx = i;
        break;
      }
    }
    if (targetWordIdx === -1) return;

    const row = el.raScriptList.querySelector(`[data-ra-line="${lineIdx}"]`);
    if (!row) return;
    row.querySelectorAll('.ra-word.active').forEach((w) => w.classList.remove('active'));
    const wordEl = row.querySelector(`[data-word="${targetWordIdx}"]`);
    if (wordEl) wordEl.classList.add('active');
  }

  function startReadAloudFrom(startIndex) {
    if (!raLines.length) return;
    const rate = parseFloat(el.raRateSelect.value) || 1.0;
    const voiceURI = el.raVoiceSelect.value;
    const shadowGapMs = el.raShadowGap.checked ? 1500 : 280;

    el.raPlayBtn.classList.add('hidden');
    el.raPauseBtn.classList.remove('hidden');
    el.raPauseBtn.textContent = '⏸️ 일시정지';
    el.raStopBtn.classList.remove('hidden');

    TTS.playQueue(raLines, {
      startIndex,
      rate,
      voiceURI,
      shadowGapMs,
      onLineStart: (idx, item) => {
        el.raScriptList.querySelectorAll('.ra-line').forEach((row, rIdx) => {
          row.classList.remove('active');
          if (rIdx < idx) row.classList.add('done');
          else row.classList.remove('done');
          const icon = row.querySelector('.ra-status-icon');
          if (icon) icon.textContent = rIdx < idx ? '✓' : '▶';
        });
        el.raScriptList.querySelectorAll('.ra-word.active').forEach((w) => w.classList.remove('active'));

        const activeRow = el.raScriptList.querySelector(`[data-ra-line="${idx}"]`);
        if (activeRow) {
          activeRow.classList.add('active');
          const icon = activeRow.querySelector('.ra-status-icon');
          if (icon) icon.textContent = '🔊';
          activeRow.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        el.raProgressLabel.textContent = `재생 중 (${idx + 1} / ${raLines.length}) · ${item.badge}`;
      },
      onWordBoundary: (idx, charIndex) => {
        highlightWordAt(idx, charIndex);
      },
      onLineEnd: (idx) => {
        const row = el.raScriptList.querySelector(`[data-ra-line="${idx}"]`);
        if (row) {
          row.querySelectorAll('.ra-word.active').forEach((w) => w.classList.remove('active'));
        }
      },
      onComplete: () => {
        resetReadAloudUI();
        showToast('오늘의 5개 표현 ReadAloud 완주! 🎉');
      }
    });
  }

  function getReviewController() {
    if (!reviewController && Review) {
      reviewController = Review.createController({
        Storage,
        TTS,
        getExpressions: () => expressions,
        getVoiceURI: () => (el.raVoiceSelect ? el.raVoiceSelect.value : ''),
        onStatsChange: () => {
          updateHeaderStats();
          updateLastSyncLabel();
        },
        showToast,
        onCloseModal: () => {
          TTS.stop();
          el.bookmarksModal.classList.remove('open');
        }
      });
    }
    return reviewController;
  }

  function openBookmarksModal() {
    const controller = getReviewController();
    if (controller) {
      resetReadAloudUI();
      controller.render(el.bookmarksBody);
      el.bookmarksModal.classList.add('open');
      return;
    }

    const saved = Storage.loadState();
    const bookmarkedItems = expressions.filter((e) => saved.bookmarks.includes(e.id));

    if (!bookmarkedItems.length) {
      el.bookmarksBody.innerHTML =
        '<p style="color:var(--muted);font-size:14px;padding:16px 0;">아직 북마크한 표현이 없어요. 퀴즈나 피드백 화면에서 ☆ 북마크를 눌러 저장해 보세요!</p>';
    } else {
      el.bookmarksBody.innerHTML = bookmarkedItems
        .map((item) => {
          const exampleText = (item.examples && item.examples.casual) || '';
          const speakText = exampleText
            ? `${item.expression}. ${exampleText}`
            : item.expression;
          return `
          <div class="bookmark-item">
            <div class="bookmark-item-main">
              <div style="font-weight:800;font-size:15px;">${escapeHtml(item.expression)} <span style="color:var(--coral);font-size:13px;font-weight:700;">${escapeHtml(item.meaning)}</span></div>
              <div style="font-size:13px;color:var(--charcoal-light);margin-top:4px;">"${escapeHtml(exampleText)}"</div>
              <div style="font-size:12px;color:var(--muted);margin-top:2px;">피해야 할 콩글리시: ${escapeHtml(item.konglish)} ❌</div>
              <div class="bookmark-tts-row">
                <button type="button" class="tts-btn" data-bm-tts="${escapeHtml(speakText)}" data-rate="0.75">🐢 0.75x</button>
                <button type="button" class="tts-btn" data-bm-tts="${escapeHtml(speakText)}" data-rate="1.0">🔊 1.0x</button>
              </div>
            </div>
            <button type="button" class="bookmark-btn active" data-modal-unbookmark="${item.id}">해제</button>
          </div>
        `;
        })
        .join('');

      el.bookmarksBody.querySelectorAll('[data-bm-tts]').forEach((btn) => {
        btn.addEventListener('click', () => {
          resetReadAloudUI();
          TTS.speak(
            btn.dataset.bmTts,
            parseFloat(btn.dataset.rate),
            btn,
            el.raVoiceSelect ? el.raVoiceSelect.value : ''
          );
        });
      });

      el.bookmarksBody.querySelectorAll('[data-modal-unbookmark]').forEach((btn) => {
        btn.addEventListener('click', () => {
          TTS.stop();
          Storage.toggleBookmark(btn.dataset.modalUnbookmark, false);
          updateHeaderStats();
          openBookmarksModal();
        });
      });
    }

    el.bookmarksModal.classList.add('open');
  }

  function openSettingsModal() {
    const saved = Storage.loadState();
    el.aiProviderSelect.value = saved.aiConfig.provider || 'builtin';
    el.aiApiKeyInput.value = saved.aiConfig.apiKey || '';
    if (el.gsWebAppUrlInput) {
      el.gsWebAppUrlInput.value = Storage.getWebAppUrl();
    }
    el.settingsModal.classList.add('open');
  }

  function updateSyncTimeLabel(statusText = null) {
    if (!el.lastSyncLabel) return;
    if (statusText) {
      el.lastSyncLabel.textContent = statusText;
      return;
    }
    const ts = Storage.getLastSyncAt();
    if (!ts) {
      el.lastSyncLabel.textContent = '동기화 대기';
      return;
    }
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    el.lastSyncLabel.textContent = `동기화 ${hh}:${mm}`;
  }

  async function runSheetSync({ manual = false } = {}) {
    if (el.syncSheetBtn) el.syncSheetBtn.disabled = true;
    if (manual) updateSyncTimeLabel('동기화 중...');
    try {
      const res = await Storage.syncWithRemote({ forcePush: manual });
      if (res.action === 'error') {
        updateSyncTimeLabel('로컬 모드');
        if (manual) showToast(`시트 동기화 실패 (${res.error}) · 로컬에 저장됨`);
        return;
      }
      updateSyncTimeLabel();
      if (res.action === 'pulled') {
        refreshUserProfileUI();
        updateHeaderStats();
        startNewQuiz({ keepSame: false, scroll: false });
        if (manual) showToast('Google 시트에서 최신 기록을 불러왔어요!');
      } else if (manual) {
        showToast('Google 시트에 학습 기록을 동기화했어요!');
      }
    } finally {
      if (el.syncSheetBtn) el.syncSheetBtn.disabled = false;
    }
  }

  function init() {
    updateHeaderStats();

    el.levelBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        el.levelBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.selectedLevel = btn.dataset.level;
      });
    });

    el.startQuizBtn.addEventListener('click', () => {
      startNewQuiz({ keepSame: false });
      showToast('오늘의 5개 표현 세트를 생성했어요!');
    });

    el.practiceBookmarksBtn.addEventListener('click', () => {
      const saved = Storage.loadState();
      if (!saved.bookmarks.length) return;
      startNewQuiz({ customPoolIds: saved.bookmarks });
      showToast('북마크한 표현들로 복습 세트를 만들었어요!');
    });

    el.submitQuizBtn.addEventListener('click', handleSubmitQuiz);

    el.copyReadAloudBtn.addEventListener('click', async () => {
      if (!raCopyText) return;
      try {
        await navigator.clipboard.writeText(raCopyText);
        showToast('오늘의 5개 표현 텍스트가 복사되었어요!');
      } catch {
        const tmp = document.createElement('textarea');
        tmp.value = raCopyText;
        document.body.appendChild(tmp);
        tmp.select();
        document.execCommand('copy');
        document.body.removeChild(tmp);
        showToast('텍스트가 복사되었어요!');
      }
    });

    el.raPlayBtn.addEventListener('click', () => {
      startReadAloudFrom(0);
    });

    el.raPauseBtn.addEventListener('click', () => {
      if (TTS.isQueuePaused()) {
        TTS.resumeQueue();
        el.raPauseBtn.textContent = '⏸️ 일시정지';
      } else {
        TTS.pauseQueue();
        el.raPauseBtn.textContent = '▶️ 이어서 듣기';
      }
    });

    el.raStopBtn.addEventListener('click', () => {
      TTS.stop();
      resetReadAloudUI();
    });

    if ('speechSynthesis' in window) {
      window.speechSynthesis.addEventListener('voiceschanged', populateVoiceSelect);
    }

    el.openBookmarksBtn.addEventListener('click', openBookmarksModal);
    el.closeBookmarksBtn.addEventListener('click', () => {
      TTS.stop();
      el.bookmarksModal.classList.remove('open');
    });
    el.bookmarksModal.addEventListener('click', (e) => {
      if (e.target === el.bookmarksModal) {
        TTS.stop();
        el.bookmarksModal.classList.remove('open');
      }
    });

    el.openSettingsBtn.addEventListener('click', openSettingsModal);
    el.closeSettingsBtn.addEventListener('click', () =>
      el.settingsModal.classList.remove('open')
    );
    el.settingsModal.addEventListener('click', (e) => {
      if (e.target === el.settingsModal) el.settingsModal.classList.remove('open');
    });

    el.saveSettingsBtn.addEventListener('click', () => {
      Storage.saveAiConfig(el.aiProviderSelect.value, el.aiApiKeyInput.value);
      if (el.gsWebAppUrlInput) {
        Storage.setWebAppUrl(el.gsWebAppUrlInput.value);
      }
      el.settingsModal.classList.remove('open');
      showToast('설정이 저장되었어요.');
    });

    if (el.syncSheetBtn) {
      el.syncSheetBtn.addEventListener('click', () => {
        runSheetSync({ manual: true });
      });
    }

    if (el.exportBackupBtn) {
      el.exportBackupBtn.addEventListener('click', () => {
        const json = Storage.exportBackupJson();
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const today = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = `cobrizo-english-backup-${today}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showToast('JSON 백업 파일을 내보냈어요!');
      });
    }

    if (el.importBackupBtn && el.importBackupFile) {
      el.importBackupBtn.addEventListener('click', () => {
        el.importBackupFile.click();
      });
      el.importBackupFile.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            Storage.importBackupJson(String(reader.result || ''));
            refreshUserProfileUI();
            updateHeaderStats();
            startNewQuiz({ keepSame: false, scroll: false });
            updateSyncTimeLabel();
            showToast('JSON 백업을 성공적으로 불러왔어요!');
          } catch (err) {
            showToast(`백업 불러오기 실패: ${err.message}`);
          } finally {
            el.importBackupFile.value = '';
          }
        };
        reader.readAsText(file, 'utf-8');
      });
    }

    if (el.userProfileForm) {
      el.userProfileForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (el.saveUserBtn) el.saveUserBtn.disabled = true;
        try {
          const res = await Storage.saveUser(el.userNameInput.value);
          if (res.action === 'empty') {
            showToast('학습자 이름을 입력해 주세요.');
            el.userNameInput.focus();
            return;
          }
          refreshUserProfileUI();
          updateHeaderStats();
          updateSyncTimeLabel();
          if (res.synced) {
            showToast(`${res.name}님의 학습 기록을 시트에 저장했어요!`);
          } else {
            showToast(`시트 저장 실패(${res.error || '오프라인'}) · 이 기기에만 저장했어요.`);
          }
        } finally {
          if (el.saveUserBtn) el.saveUserBtn.disabled = false;
        }
      });
    }

    if (el.loadUserBtn) {
      el.loadUserBtn.addEventListener('click', async () => {
        el.loadUserBtn.disabled = true;
        try {
          const res = await Storage.loadUser(el.userNameInput.value);
          if (res.action === 'empty') {
            showToast('불러올 이름을 입력해 주세요.');
            el.userNameInput.focus();
            return;
          }
          if (res.action === 'error') {
            showToast(`시트 불러오기 오류: ${res.error}`);
            return;
          }
          if (res.action === 'not_found') {
            showToast(`'${res.name}' 이름으로 저장된 기록이 없어요.`);
            return;
          }
          refreshUserProfileUI();
          updateHeaderStats();
          updateSyncTimeLabel();
          startNewQuiz({ keepSame: false, scroll: false });
          showToast(
            res.source === 'cloud'
              ? `Google 시트에서 ${res.name}님의 기록을 불러왔어요!`
              : `${res.name}님의 로컬 기록을 불러왔어요!`
          );
        } finally {
          el.loadUserBtn.disabled = false;
        }
      });
    }

    refreshUserProfileUI();
    updateSyncTimeLabel();

    // Generate an initial set immediately from localStorage, then sync latest from Google Sheet
    startNewQuiz({ keepSame: false, scroll: false });
    runSheetSync({ manual: false });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
