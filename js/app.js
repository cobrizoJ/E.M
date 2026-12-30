/**
 * Vloglish Daily Studio - Main Application Controller
 */
(function () {
  const baseExpressions = window.VLOGLISH_EXPRESSIONS || [];
  const Storage = window.VloglishStorage;
  const TTS = window.VloglishTTS;
  const Evaluator = window.VloglishEvaluator;
  const Review = window.VloglishReview;
  let reviewController = null;
  let sharedExpressions =
    Storage && Storage.getCachedSharedExpressions
      ? Storage.getCachedSharedExpressions()
      : [];

  function getAllExpressions() {
    const seen = new Set();
    const merged = [];

    baseExpressions.forEach((item) => {
      if (!item || !item.expression) return;
      const key = String(item.expression).trim().toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      merged.push(item);
    });

    sharedExpressions.forEach((item) => {
      if (!item || !item.expression) return;
      const key = String(item.expression).trim().toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      merged.push(item);
    });

    return merged;
  }

  function isSafeHttpUrl(url) {
    return /^https?:\/\/.+/i.test(String(url || '').trim());
  }

  function buildExternalLinksHtml(expression, compact = false, sourceUrl = '') {
    const expr = String(expression || '').trim();
    const vloglishUrl = `https://vloglish.homes/?q=${encodeURIComponent(expr)}`;
    const youglishUrl = `https://youglish.com/pronounce/${encodeURIComponent(expr)}/english`;
    const youtubeUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(
      `"${expr}" english`
    )}`;
    const newsUrl = `https://news.google.com/search?q=${encodeURIComponent(
      `"${expr}"`
    )}&hl=en-US&gl=US&ceid=US:en`;
    const safeSource = isSafeHttpUrl(sourceUrl) ? String(sourceUrl).trim() : '';

    if (compact) {
      return `
        <div class="bookmark-ext-links">
          <a class="ext-link" href="${vloglishUrl}" target="_blank" rel="noopener noreferrer">🎬 Vloglish ↗</a>
          <a class="ext-link" href="${youglishUrl}" target="_blank" rel="noopener noreferrer">🎧 YouGlish ↗</a>
          <a class="ext-link" href="${youtubeUrl}" target="_blank" rel="noopener noreferrer">▶️ YouTube ↗</a>
          <a class="ext-link" href="${newsUrl}" target="_blank" rel="noopener noreferrer">📰 CNN/뉴스 ↗</a>
          ${
            safeSource
              ? `<a class="ext-link" href="${escapeHtml(safeSource)}" target="_blank" rel="noopener noreferrer">🔗 출처 원문 ↗</a>`
              : ''
          }
        </div>
      `;
    }

    return `
      <div class="external-links">
        <a class="ext-link" href="${vloglishUrl}" target="_blank" rel="noopener noreferrer">🎬 Vloglish에서 실제 영상 보기 ↗</a>
        <a class="ext-link" href="${youglishUrl}" target="_blank" rel="noopener noreferrer">🎧 YouGlish에서 발음 검색 ↗</a>
        <a class="ext-link" href="${youtubeUrl}" target="_blank" rel="noopener noreferrer">▶️ YouTube 실제 사용 검색 ↗</a>
        <a class="ext-link" href="${newsUrl}" target="_blank" rel="noopener noreferrer">📰 CNN/뉴스 문맥 검색 ↗</a>
        ${
          safeSource
            ? `<a class="ext-link" href="${escapeHtml(safeSource)}" target="_blank" rel="noopener noreferrer">🔗 출처 영상/원문 ↗</a>`
            : ''
        }
      </div>
    `;
  }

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
    appModeBtns: document.querySelectorAll('.app-mode-btn'),
    heroCard: document.getElementById('heroCard'),
    shadowingSection: document.getElementById('shadowingSection'),
    levelBtns: document.querySelectorAll('.level-btn'),
    startQuizBtn: document.getElementById('startQuizBtn'),
    practiceBookmarksBtn: document.getElementById('practiceBookmarksBtn'),
    openAddExprBtn: document.getElementById('openAddExprBtn'),
    addExprModal: document.getElementById('addExprModal'),
    closeAddExprBtn: document.getElementById('closeAddExprBtn'),
    cancelAddExprBtn: document.getElementById('cancelAddExprBtn'),
    stepPill1: document.getElementById('stepPill1'),
    stepPill2: document.getElementById('stepPill2'),
    addExprStep1: document.getElementById('addExprStep1'),
    addExprStep2: document.getElementById('addExprStep2'),
    addExprAiStatus: document.getElementById('addExprAiStatus'),
    addExprApiError: document.getElementById('addExprApiError'),
    addExprApiErrorText: document.getElementById('addExprApiErrorText'),
    openFallbackDraftBtn: document.getElementById('openFallbackDraftBtn'),
    addExprForm: document.getElementById('addExprForm'),
    addExprWord: document.getElementById('addExprWord'),
    addExprMeaning: document.getElementById('addExprMeaning'),
    addExprLevel: document.getElementById('addExprLevel'),
    addExprTag: document.getElementById('addExprTag'),
    addExprManualDetails: document.getElementById('addExprManualDetails'),
    addExprCasual: document.getElementById('addExprCasual'),
    addExprTextbook: document.getElementById('addExprTextbook'),
    addExprKonglish: document.getElementById('addExprKonglish'),
    addExprBookmarkCheck: document.getElementById('addExprBookmarkCheck'),
    submitAddExprBtn: document.getElementById('submitAddExprBtn'),
    tagPresetChips: document.querySelectorAll('.tag-preset-chip'),
    draftSourceBanner: document.getElementById('draftSourceBanner'),
    draftPreviewCard: document.getElementById('draftPreviewCard'),
    draftModeBadge: document.getElementById('draftModeBadge'),
    draftPreviewWord: document.getElementById('draftPreviewWord'),
    draftEditIpa: document.getElementById('draftEditIpa'),
    draftEditMeaning: document.getElementById('draftEditMeaning'),
    draftEditKonglish: document.getElementById('draftEditKonglish'),
    draftEditLevel: document.getElementById('draftEditLevel'),
    draftEditTag: document.getElementById('draftEditTag'),
    draftEditCasual: document.getElementById('draftEditCasual'),
    draftEditTextbook: document.getElementById('draftEditTextbook'),
    draftEditPrompt1: document.getElementById('draftEditPrompt1'),
    draftEditPrompt2: document.getElementById('draftEditPrompt2'),
    draftEditHangul: document.getElementById('draftEditHangul'),
    draftEditContextDesc: document.getElementById('draftEditContextDesc'),
    draftEditPronTip: document.getElementById('draftEditPronTip'),
    backToStep1Btn: document.getElementById('backToStep1Btn'),
    regenerateDraftBtn: document.getElementById('regenerateDraftBtn'),
    confirmSaveDraftBtn: document.getElementById('confirmSaveDraftBtn'),
    addModeSingleBtn: document.getElementById('addModeSingleBtn'),
    addModeBatchBtn: document.getElementById('addModeBatchBtn'),
    addModeExcelBtn: document.getElementById('addModeExcelBtn'),
    addExprSinglePane: document.getElementById('addExprSinglePane'),
    addExprBatchPane: document.getElementById('addExprBatchPane'),
    addExprExcelPane: document.getElementById('addExprExcelPane'),
    downloadCsvTemplateBtn: document.getElementById('downloadCsvTemplateBtn'),
    excelDropzone: document.getElementById('excelDropzone'),
    excelFileInput: document.getElementById('excelFileInput'),
    selectExcelFileBtn: document.getElementById('selectExcelFileBtn'),
    excelParseStatus: document.getElementById('excelParseStatus'),
    cancelExcelBtn: document.getElementById('cancelExcelBtn'),
    batchAiFillBtn: document.getElementById('batchAiFillBtn'),
    batchStepPill1: document.getElementById('batchStepPill1'),
    batchStepPill2: document.getElementById('batchStepPill2'),
    batchExprStep1: document.getElementById('batchExprStep1'),
    batchExprStep2: document.getElementById('batchExprStep2'),
    batchExprAiStatus: document.getElementById('batchExprAiStatus'),
    batchExprError: document.getElementById('batchExprError'),
    batchExprErrorText: document.getElementById('batchExprErrorText'),
    batchErrorRetryRow: document.getElementById('batchErrorRetryRow'),
    retryBatchExtractBtn: document.getElementById('retryBatchExtractBtn'),
    batchRawErrorDetails: document.getElementById('batchRawErrorDetails'),
    batchRawErrorPre: document.getElementById('batchRawErrorPre'),
    batchTitleFallbackBox: document.getElementById('batchTitleFallbackBox'),
    batchTitleFallbackMeta: document.getElementById('batchTitleFallbackMeta'),
    runTitleEstimateBtn: document.getElementById('runTitleEstimateBtn'),
    focusTranscriptBtn: document.getElementById('focusTranscriptBtn'),
    batchExtractForm: document.getElementById('batchExtractForm'),
    batchSourceUrl: document.getElementById('batchSourceUrl'),
    batchTranscriptInput: document.getElementById('batchTranscriptInput'),
    batchExtractCount: document.getElementById('batchExtractCount'),
    batchDefaultTag: document.getElementById('batchDefaultTag'),
    cancelBatchBtn: document.getElementById('cancelBatchBtn'),
    startBatchExtractBtn: document.getElementById('startBatchExtractBtn'),
    batchPreviewBanner: document.getElementById('batchPreviewBanner'),
    batchSelectAllCheck: document.getElementById('batchSelectAllCheck'),
    batchSelectedCount: document.getElementById('batchSelectedCount'),
    batchDraftList: document.getElementById('batchDraftList'),
    batchBookmarkCheck: document.getElementById('batchBookmarkCheck'),
    batchBackBtn: document.getElementById('batchBackBtn'),
    batchRegenerateBtn: document.getElementById('batchRegenerateBtn'),
    confirmBatchSaveBtn: document.getElementById('confirmBatchSaveBtn'),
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
    settingsKeyError: document.getElementById('settingsKeyError'),
    ttsProviderSelect: document.getElementById('ttsProviderSelect'),
    ttsVoicePresetSelect: document.getElementById('ttsVoicePresetSelect'),
    ttsApiKeyField: document.getElementById('ttsApiKeyField'),
    ttsApiKeyInput: document.getElementById('ttsApiKeyInput'),
    ttsElevenVoiceIdField: document.getElementById('ttsElevenVoiceIdField'),
    ttsElevenVoiceIdInput: document.getElementById('ttsElevenVoiceIdInput'),
    shadowVoicePresetSelect: document.getElementById('shadowVoicePresetSelect'),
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

  function showToast(msg, duration = 2600) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      el.toast.classList.remove('show');
    }, duration);
  }

  function updateHeaderStats() {
    const saved = Storage.loadState();
    const streak = Storage.getEffectiveStreak(saved);
    const totalCount = getAllExpressions().length;
    el.streakBadge.textContent = `🔥 ${streak}일 연속`;
    el.completedBadge.textContent = `✅ ${saved.completedIds.length}/${totalCount} 완료`;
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
    let pool = getAllExpressions();
    if (customPoolIds && customPoolIds.length > 0) {
      pool = pool.filter((e) => customPoolIds.includes(e.id));
    } else if (level !== 'all') {
      pool = pool.filter((e) => e.level === level);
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
                ${
                  item.isCustom
                    ? `<span class="custom-expr-badge" title="등록자: ${escapeHtml(item.createdBy || '익명')}">🌐 공용</span>`
                    : ''
                }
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
    const { mode, results, fallbackError } = await Evaluator.evaluateQuiz(
      state.currentQuiz,
      state.answers,
      state.promptIndex,
      saved.aiConfig
    );

    if (fallbackError) {
      showToast(`⚠️ ${fallbackError} (내장 채점으로 대체됨)`, 4200);
    }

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

  function normalizeExampleForCompare(str) {
    return String(str || '')
      .trim()
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[—–]/g, '-')
      .replace(/[^a-z0-9'\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isDuplicateExample(casual, textbook) {
    const a = normalizeExampleForCompare(casual);
    const b = normalizeExampleForCompare(textbook);
    if (!b) return true;
    return a === b;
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

    const buildPitchSvg = (pitchType) => {
      if (!pitchType || pitchType === 'none') return '';
      if (pitchType === 'rise') {
        return '<svg class="pv-pitch-svg" viewBox="0 0 100 22" preserveAspectRatio="none" aria-hidden="true"><path d="M4,18 C34,16 66,4 96,4" /></svg>';
      }
      if (pitchType === 'fall') {
        return '<svg class="pv-pitch-svg" viewBox="0 0 100 22" preserveAspectRatio="none" aria-hidden="true"><path d="M4,6 C34,4 66,18 96,17" /></svg>';
      }
      return '<svg class="pv-pitch-svg" viewBox="0 0 100 22" preserveAspectRatio="none" aria-hidden="true"><path d="M4,17 C24,2 46,2 64,15 C78,21 90,19 96,16" /></svg>';
    };

    const renderHighlightedSyllable = (fullText, highlightPart, hlClass, restClass) => {
      const text = String(fullText || '');
      const part = String(highlightPart || '');
      if (!text) return '';
      if (!part) return `<span class="${hlClass}">${escapeHtml(text)}</span>`;
      const pos = text.toLowerCase().indexOf(part.toLowerCase());
      if (pos === -1) return `<span class="${hlClass}">${escapeHtml(text)}</span>`;
      const before = text.slice(0, pos);
      const match = text.slice(pos, pos + part.length);
      const after = text.slice(pos + part.length);
      return `${before ? `<span class="${restClass}">${escapeHtml(before)}</span>` : ''}<span class="${hlClass}">${escapeHtml(match)}</span>${after ? `<span class="${restClass}">${escapeHtml(after)}</span>` : ''}`;
    };

    const parseYouTubeStartSeconds = (rawUrl) => {
      try {
        const u = new URL(String(rawUrl || '').trim());
        const t = u.searchParams.get('t') || u.searchParams.get('start') || '';
        if (!t) return 0;
        if (/^\d+$/.test(t)) return Number(t);
        const m = t.match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i);
        if (!m) return 0;
        return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
      } catch {
        return 0;
      }
    };

    const formatSecondsLabel = (sec) => {
      if (!sec || sec <= 0) return '';
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return `${m}:${String(s).padStart(2, '0')}`;
    };

    const buildPronVisualGuideHtml = (resultIdx, sentence, pronunciation, expression, item = null) => {
      const tokens =
        Evaluator && typeof Evaluator.buildVisualPronunciation === 'function'
          ? Evaluator.buildVisualPronunciation(sentence, pronunciation, expression)
          : [];
      if (!tokens.length) return '';

      const runs = [];
      let i = 0;
      while (i < tokens.length) {
        const lbl = tokens[i].label || '';
        if (lbl) {
          const groupTokens = [];
          while (i < tokens.length && (tokens[i].label || '') === lbl) {
            groupTokens.push({ token: tokens[i], index: i });
            i++;
          }
          runs.push({ type: 'group', label: lbl, items: groupTokens });
        } else {
          runs.push({ type: 'single', token: tokens[i], index: i });
          i++;
        }
      }

      const renderSingleToken = (t, tIdx) => {
        const role = t.role || 'normal';
        const isStress = Boolean(t.stress) || role === 'stress';
        const roleClass =
          role === 'stress'
            ? 'is-stress'
            : role === 'weak' || role === 'reduced'
            ? 'is-weak'
            : role === 'link'
            ? 'is-link'
            : 'is-normal';
        const enText = t.en || t.text || '';
        const enHtml = isStress
          ? renderHighlightedSyllable(enText, t.stressPart, 'pv-stress-hl', 'pv-stress-rest')
          : escapeHtml(enText);
        const koHtml = t.ko
          ? isStress
            ? renderHighlightedSyllable(t.ko, t.koStressPart, 'pv-ko-hl', 'pv-ko-rest')
            : escapeHtml(t.ko)
          : '';
        const speakPhrase =
          t.linkNext && tokens[tIdx + 1]
            ? `${enText} ${tokens[tIdx + 1].en || tokens[tIdx + 1].text || ''}`
            : enText;
        const pitchSvg = isStress ? buildPitchSvg(t.pitch) : '';
        const liaisonSvg =
          t.linkNext || role === 'link'
            ? '<svg class="pv-liaison-arc" viewBox="0 0 36 12" aria-hidden="true"><path d="M3,2 Q18,12 33,2" /></svg>'
            : '';

        return `
          <button type="button" class="pv-token ${roleClass}${isStress && role === 'link' ? ' is-stress' : ''}" data-pv-id="${escapeHtml(t.id || `pv-${tIdx}`)}" data-pv-idx="${tIdx}" data-pv-speak="${escapeHtml(speakPhrase)}" data-pv-rate="${role === 'weak' || role === 'reduced' ? '1.12' : '0.92'}" title="클릭해서 이 구간 발음 듣기">
            <span class="pv-pitch-slot">${pitchSvg}</span>
            <span class="pv-en">${enHtml}</span>
            <span class="pv-liaison-slot">${liaisonSvg}</span>
            <span class="pv-ko">${koHtml}</span>
          </button>
        `;
      };

      const flowHtml = runs
        .map((run) => {
          if (run.type === 'single') {
            return renderSingleToken(run.token, run.index);
          }
          const groupText = run.items.map((x) => x.token.en || x.token.text || '').join(' ');
          return `
            <div class="pv-group">
              <button type="button" class="pv-callout" data-pv-speak="${escapeHtml(groupText)}" data-pv-rate="1.1" title="가속/약화 구간만 듣기">
                <span class="pv-callout-pill">${escapeHtml(run.label)}</span>
                <span class="pv-callout-arrow"></span>
                <span class="pv-bracket"></span>
              </button>
              <div class="pv-group-tokens">
                ${run.items.map((x) => renderSingleToken(x.token, x.index)).join('')}
              </div>
            </div>
          `;
        })
        .join('');

      const segmentChips = [];
      runs.forEach((run) => {
        if (run.type === 'group') {
          const txt = run.items.map((x) => x.token.en || x.token.text || '').join(' ');
          segmentChips.push({ label: run.label.replace(/\s*\(.*?\)/, ''), text: txt, rate: 1.1 });
        }
      });
      const stressedWords = tokens
        .filter((t) => Boolean(t.stress) || t.role === 'stress')
        .map((t) => t.en || t.text || '')
        .filter(Boolean);
      if (stressedWords.length) {
        segmentChips.push({ label: '강조 구간', text: stressedWords.join(' '), rate: 0.9 });
      }

      const exprStr = String(expression || '').trim();
      const youglishUrl = `https://youglish.com/pronounce/${encodeURIComponent(exprStr)}/english`;
      const vloglishUrl = `https://vloglish.homes/?q=${encodeURIComponent(exprStr)}`;
      const sourceUrl = item && item.sourceUrl ? String(item.sourceUrl).trim() : '';
      const ytVideoId =
        sourceUrl && Storage && typeof Storage.parseYouTubeVideoId === 'function'
          ? Storage.parseYouTubeVideoId(sourceUrl)
          : '';
      const ytStartSec = ytVideoId ? parseYouTubeStartSeconds(sourceUrl) : 0;
      const ytStartLabel = formatSecondsLabel(ytStartSec);
      const sourceQuote = item && item.sourceQuote ? String(item.sourceQuote).trim() : '';

      return `
        <div class="pron-visual-card" data-pv-card="${resultIdx}">
          <div class="pv-toolbar">
            <span class="pv-badge">🎬 원어민 강세·연음 리듬</span>
            <div class="pv-actions">
              <button type="button" class="pv-play-btn is-rhythm" data-pv-rhythm="${resultIdx}" data-rate="1.0">🎯 리듬 재생</button>
              <button type="button" class="pv-play-btn" data-pv-rhythm="${resultIdx}" data-rate="0.75">🐢 0.75x</button>
              <button type="button" class="pv-play-btn" data-pv-rhythm="${resultIdx}" data-rate="1.0">🔊 1.0x</button>
              <button type="button" class="pv-play-btn is-toggle" data-pv-skip-weak="${resultIdx}" aria-pressed="false" title="약화(weak) 구간을 건너뛰고 강세 위주로 듣기">🔇 약화 스킵</button>
              <button type="button" class="pv-play-btn is-natural" data-pv-natural="${escapeHtml(sentence)}" title="브라우저 기본 음성으로 문장 전체를 자연스럽게 듣기">🗣️ 전체 자연스럽게 듣기</button>
            </div>
          </div>
          <div class="pv-stage">
            <div class="pv-flow">${flowHtml}</div>
          </div>
          ${
            segmentChips.length
              ? `<div class="pv-segment-bar">${segmentChips
                  .map(
                    (c) =>
                      `<button type="button" class="pv-seg-chip" data-pv-speak="${escapeHtml(c.text)}" data-pv-rate="${c.rate}">▶ ${escapeHtml(c.label)}: "${escapeHtml(c.text)}"</button>`
                  )
                  .join('')}</div>`
              : ''
          }
          <div class="pv-media-actions">
            ${
              ytVideoId
                ? `<a class="pv-media-btn is-yt-open" href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">▶️ YouTube에서 열기 ↗</a>`
                : isSafeHttpUrl(sourceUrl)
                ? `<a class="pv-media-btn is-yt-open" href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">🔗 출처 영상/원문 열기 ↗</a>`
                : ''
            }
            <a class="pv-media-btn" href="${youglishUrl}" target="_blank" rel="noopener noreferrer">🎧 YouGlish 발음 보기 ↗</a>
            <a class="pv-media-btn" href="${vloglishUrl}" target="_blank" rel="noopener noreferrer">🎬 Vloglish 예문 보기 ↗</a>
            ${
              ytVideoId
                ? `<button type="button" class="pv-media-btn is-yt" data-yt-preview="${resultIdx}">📺 임베드 미리보기</button>`
                : ''
            }
          </div>
          ${
            ytVideoId
              ? `<div class="yt-embed-box" id="ytPreview-${resultIdx}" hidden data-yt-id="${escapeHtml(ytVideoId)}" data-yt-start="${ytStartSec}" data-yt-url="${escapeHtml(sourceUrl)}">
                  <div class="yt-embed-memo">
                    <span>📌 구간 메모${ytStartLabel ? ` (${escapeHtml(ytStartLabel)}~)` : ''}: ${sourceQuote ? `“${escapeHtml(sourceQuote)}”` : '등록된 유튜브 출처 영상'}</span>
                    <button type="button" class="yt-fallback-trigger" data-yt-fallback="${resultIdx}" title="오류 153 등으로 재생되지 않을 때 누르세요">오류 153 / 재생 안 됨?</button>
                  </div>
                  <div class="yt-iframe-slot"></div>
                </div>`
              : ''
          }
        </div>
      `;
    };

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
        const duplicateExample = isDuplicateExample(
          res.recommendedCasual,
          res.recommendedTextbook
        );
        const primaryExampleLabel = duplicateExample
          ? '💬 원어민 추천 예문'
          : '💬 원어민 추천 ① · 자연스러운 구어체';

        return `
          <article class="feedback-card">
            <div class="card-meta-row">
              <div class="meta-left">
                <span class="no-badge">Q${idx + 1} · NO.${escapeHtml(item.no)}</span>
                <span class="status-badge ${res.status}">${statusText} (${res.score}점)</span>
                <span class="context-tag">#${escapeHtml(item.contextTag)}</span>
                ${
                  item.isCustom
                    ? `<span class="custom-expr-badge" title="등록자: ${escapeHtml(item.createdBy || '익명')}">🌐 공용</span>`
                    : ''
                }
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
                  <span class="sentence-tag">${primaryExampleLabel}</span>
                  <div class="sentence-text">${escapeHtml(res.recommendedCasual)}</div>
                </div>
                <div class="tts-controls">
                  <button type="button" class="tts-btn" data-tts="${escapeHtml(res.recommendedCasual)}" data-rate="0.75">🐢 0.75x</button>
                  <button type="button" class="tts-btn" data-tts="${escapeHtml(res.recommendedCasual)}" data-rate="1.0">🔊 1.0x</button>
                </div>
              </div>

              ${
                duplicateExample
                  ? ''
                  : `<div class="sentence-row">
                <div class="sentence-content">
                  <span class="sentence-tag">📘 원어민 추천 ② · 교재 핵심 예문</span>
                  <div class="sentence-text">${escapeHtml(res.recommendedTextbook)}</div>
                </div>
                <div class="tts-controls">
                  <button type="button" class="tts-btn" data-tts="${escapeHtml(res.recommendedTextbook)}" data-rate="0.75">🐢 0.75x</button>
                  <button type="button" class="tts-btn" data-tts="${escapeHtml(res.recommendedTextbook)}" data-rate="1.0">🔊 1.0x</button>
                </div>
              </div>`
              }
            </div>

            <div class="feedback-panels">
              <div class="panel-box">
                <h5>🧠 문법·어휘·뉘앙스 맞춤 피드백</h5>
                <p>${escapeHtml(res.feedback)}</p>
              </div>
              <div class="panel-box pron-panel">
                <h5>🎙️ 원어민 연음 가이드</h5>
                ${buildPronVisualGuideHtml(idx, res.recommendedCasual, res.pronunciation, item.expression, item)}
                <span class="hangul-pron">[ ${escapeHtml(res.pronunciation.hangul)} ]</span>
                <p>${escapeHtml(res.pronunciation.tip)}</p>
              </div>
            </div>

            ${
              item.sourceQuote
                ? `<div class="source-quote-note">💬 원문 발화/문맥: “${escapeHtml(item.sourceQuote)}”</div>`
                : ''
            }
            ${buildExternalLinksHtml(item.expression, false, item.sourceUrl)}
          </article>
        `;
      })
      .join('');

    // Wire TTS buttons (sentence rows + natural full-sentence fallback button)
    el.feedbackList.querySelectorAll('[data-tts], [data-pv-natural]').forEach((btn) => {
      btn.addEventListener('click', () => {
        resetReadAloudUI();
        TTS.speak(
          btn.dataset.tts || btn.dataset.pvNatural,
          parseFloat(btn.dataset.rate) || 1.0,
          btn,
          el.raVoiceSelect.value
        );
      });
    });

    // Wire weak-segment skip toggle
    el.feedbackList.querySelectorAll('[data-pv-skip-weak]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextPressed = btn.getAttribute('aria-pressed') !== 'true';
        btn.setAttribute('aria-pressed', nextPressed ? 'true' : 'false');
        btn.classList.toggle('is-active', nextPressed);
        btn.textContent = nextPressed ? '🔇 약화 스킵 ON' : '🔇 약화 스킵';
      });
    });

    const showYtBlockedFallback = (box) => {
      if (!box) return;
      const ytUrl = box.dataset.ytUrl || '#';
      box.innerHTML = `
        <div class="yt-blocked-notice">
          <p>이 영상은 외부 재생이 차단되어 있어요. YouTube에서 바로 열어 주세요.</p>
          <a class="pv-media-btn is-yt-open" href="${escapeHtml(ytUrl)}" target="_blank" rel="noopener noreferrer">▶️ YouTube에서 열기 ↗</a>
        </div>
      `;
    };

    // Wire YouTube embed preview toggle (lazy-loads iframe only on click)
    el.feedbackList.querySelectorAll('[data-yt-preview]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = btn.dataset.ytPreview;
        const box = document.getElementById(`ytPreview-${idx}`);
        if (!box) return;
        const willOpen = box.hidden;
        box.hidden = !willOpen;
        btn.classList.toggle('is-active', willOpen);
        if (willOpen) {
          const slot = box.querySelector('.yt-iframe-slot');
          const videoId = box.dataset.ytId;
          const startSec = Number(box.dataset.ytStart || 0);
          if (slot && videoId && !slot.dataset.loaded) {
            const startParam = startSec > 0 ? `&start=${startSec}` : '';
            const iframe = document.createElement('iframe');
            iframe.src = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?rel=0${startParam}`;
            iframe.title = 'YouTube 미리보기';
            iframe.allow =
              'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
            iframe.allowFullscreen = true;
            iframe.loading = 'lazy';
            iframe.referrerPolicy = 'strict-origin-when-cross-origin';
            iframe.addEventListener('error', () => showYtBlockedFallback(box));
            slot.innerHTML = '';
            slot.appendChild(iframe);
            slot.dataset.loaded = 'true';
          }
        }
      });
    });

    el.feedbackList.querySelectorAll('[data-yt-fallback]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const box = document.getElementById(`ytPreview-${btn.dataset.ytFallback}`);
        showYtBlockedFallback(box);
      });
    });

    // Wire segment & token click playback inside pronunciation visual guide
    el.feedbackList.querySelectorAll('[data-pv-speak]').forEach((btn) => {
      btn.addEventListener('click', () => {
        resetReadAloudUI();
        const phrase = btn.dataset.pvSpeak;
        const rate = parseFloat(btn.dataset.pvRate) || 0.95;
        TTS.speak(phrase, rate, btn, el.raVoiceSelect.value, {
          onStart: () => btn.classList.add('is-playing-token'),
          onEnd: () => btn.classList.remove('is-playing-token')
        });
      });
    });

    // Wire rhythm-guided segment playback (리듬 재생 / 0.75x / 1.0x)
    el.feedbackList.querySelectorAll('[data-pv-rhythm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const resIdx = Number(btn.dataset.pvRhythm);
        const baseRate = parseFloat(btn.dataset.rate) || 1.0;
        const res = state.results[resIdx];
        const item = state.currentQuiz[resIdx];
        if (!res || !item) return;

        const tokens =
          Evaluator && typeof Evaluator.buildVisualPronunciation === 'function'
            ? Evaluator.buildVisualPronunciation(
                res.recommendedCasual,
                res.pronunciation,
                item.expression
              )
            : [];
        if (!tokens.length) return;

        const cardEl = el.feedbackList.querySelector(`[data-pv-card="${resIdx}"]`);
        const skipWeakBtn = cardEl
          ? cardEl.querySelector(`[data-pv-skip-weak="${resIdx}"]`)
          : null;
        const skipWeak = Boolean(
          skipWeakBtn && skipWeakBtn.getAttribute('aria-pressed') === 'true'
        );

        const clearTokenHighlights = () => {
          if (!cardEl) return;
          cardEl.querySelectorAll('.is-playing-token').forEach((node) => {
            node.classList.remove('is-playing-token');
          });
        };

        const segments = tokens.map((t, tIdx) => {
          const role = t.role || 'normal';
          const isStress = Boolean(t.stress) || role === 'stress';
          const isWeak = role === 'weak' || role === 'reduced';
          const isLink = role === 'link';
          return {
            role,
            text: t.en || t.text || '',
            indices: [tIdx],
            rateMultiplier: isWeak ? 1.18 : isStress ? 0.92 : isLink ? 1.02 : 1.0,
            pitch: isWeak ? 0.94 : isStress ? 1.12 : isLink ? 1.04 : 1.0,
            volume: isWeak ? 0.65 : isStress ? 1.0 : isLink ? 0.95 : 0.9,
            skip: isWeak && skipWeak,
            gapMs: 30
          };
        });

        resetReadAloudUI();
        TTS.playRhythm(segments, {
          rate: baseRate,
          voiceURI: el.raVoiceSelect.value,
          btnEl: btn,
          onSegmentStart: (segIdx, seg) => {
            clearTokenHighlights();
            if (!cardEl || !seg.indices) return;
            seg.indices.forEach((ti) => {
              const tokEl = cardEl.querySelector(`[data-pv-idx="${ti}"]`);
              if (tokEl) tokEl.classList.add('is-playing-token');
            });
          },
          onSegmentEnd: () => {
            clearTokenHighlights();
          },
          onComplete: clearTokenHighlights,
          onStop: clearTokenHighlights
        });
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
      const duplicateExample = isDuplicateExample(
        res.recommendedCasual,
        res.recommendedTextbook
      );

      raLines.push({
        badge: `${idx + 1}. 핵심 표현`,
        text: `${item.expression}.`,
        isHeading: true
      });
      raLines.push({
        badge: duplicateExample ? `Q${idx + 1} · 추천 예문` : `Q${idx + 1} · 구어체`,
        text: res.recommendedCasual,
        isHeading: false
      });

      if (!duplicateExample) {
        raLines.push({
          badge: `Q${idx + 1} · 교재 예문`,
          text: res.recommendedTextbook,
          isHeading: false
        });
      }

      copyBlocks.push(
        duplicateExample
          ? `[${idx + 1}. ${item.expression} (${item.meaning})]\n- ${res.recommendedCasual}`
          : `[${idx + 1}. ${item.expression} (${item.meaning})]\n- ${res.recommendedCasual}\n- ${res.recommendedTextbook}`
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
        getExpressions: () => getAllExpressions(),
        getVoiceURI: () => (el.raVoiceSelect ? el.raVoiceSelect.value : ''),
        onStatsChange: () => {
          updateHeaderStats();
          updateSyncTimeLabel();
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
    const bookmarkedItems = getAllExpressions().filter((e) => saved.bookmarks.includes(e.id));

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
              ${buildExternalLinksHtml(item.expression, true, item.sourceUrl)}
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

  function hideSettingsKeyError() {
    if (!el.settingsKeyError) return;
    el.settingsKeyError.textContent = '';
    el.settingsKeyError.classList.add('hidden');
  }

  function showSettingsKeyError(msg) {
    if (!el.settingsKeyError) return;
    el.settingsKeyError.textContent = msg;
    el.settingsKeyError.classList.remove('hidden');
  }

  function updateTtsSettingsVisibility() {
    if (!el.ttsProviderSelect) return;
    const provider = el.ttsProviderSelect.value || 'browser';
    const presetId = el.ttsVoicePresetSelect ? el.ttsVoicePresetSelect.value : '';
    if (el.ttsApiKeyField) {
      el.ttsApiKeyField.classList.toggle('hidden', provider === 'browser');
    }
    if (el.ttsElevenVoiceIdField) {
      el.ttsElevenVoiceIdField.classList.toggle(
        'hidden',
        !(provider === 'elevenlabs' && presetId === 'elevenlabs-custom')
      );
    }
  }

  function populateSettingsTtsPresets(provider, selectedPresetId = '') {
    if (!el.ttsVoicePresetSelect || !TTS || typeof TTS.getVoicePresets !== 'function') return;
    const list = TTS.getVoicePresets(provider || 'browser');
    el.ttsVoicePresetSelect.innerHTML = list
      .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`)
      .join('');
    if (selectedPresetId && list.some((p) => p.id === selectedPresetId)) {
      el.ttsVoicePresetSelect.value = selectedPresetId;
    } else if (list.length) {
      el.ttsVoicePresetSelect.value = list[0].id;
    }
    updateTtsSettingsVisibility();
  }

  function populateShadowVoiceSelect(selectedPresetId = '') {
    if (!el.shadowVoicePresetSelect || !TTS || typeof TTS.getVoicePresets !== 'function') return;
    const groups = [
      { provider: 'browser', label: '브라우저 기본 음성 (무료)' },
      { provider: 'openai', label: 'OpenAI TTS (원어민 프리셋)' },
      { provider: 'elevenlabs', label: 'ElevenLabs TTS (스튜디오)' }
    ];
    el.shadowVoicePresetSelect.innerHTML = groups
      .map((g) => {
        const items = TTS.getVoicePresets(g.provider);
        return `<optgroup label="${escapeHtml(g.label)}">${items
          .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`)
          .join('')}</optgroup>`;
      })
      .join('');
    const saved = Storage.loadState();
    const target =
      selectedPresetId || (saved.ttsConfig && saved.ttsConfig.voicePreset) || 'browser-auto';
    el.shadowVoicePresetSelect.value = target;
  }

  function openSettingsModal() {
    const saved = Storage.loadState();
    el.aiProviderSelect.value = saved.aiConfig.provider || 'builtin';
    el.aiApiKeyInput.value = saved.aiConfig.apiKey || '';
    hideSettingsKeyError();
    const ttsCfg = saved.ttsConfig || {
      provider: 'browser',
      voicePreset: 'browser-auto',
      apiKey: '',
      elevenLabsVoiceId: ''
    };
    if (el.ttsProviderSelect) el.ttsProviderSelect.value = ttsCfg.provider || 'browser';
    if (el.ttsApiKeyInput) el.ttsApiKeyInput.value = ttsCfg.apiKey || '';
    if (el.ttsElevenVoiceIdInput) {
      el.ttsElevenVoiceIdInput.value = ttsCfg.elevenLabsVoiceId || '';
    }
    populateSettingsTtsPresets(ttsCfg.provider || 'browser', ttsCfg.voicePreset || 'browser-auto');
    if (el.gsWebAppUrlInput) {
      el.gsWebAppUrlInput.value = Storage.getWebAppUrl();
    }
    el.settingsModal.classList.add('open');
  }

  let pendingDraftInput = null;
  let pendingDraftResult = null;
  let pendingOverwriteItem = null;
  let addModalMode = 'single'; // 'single' | 'batch'
  let batchLastParams = null;
  let batchRetryParams = null;
  let batchDraftItems = [];
  let pendingTitleFallbackMeta = null;

  function hideBatchError() {
    if (!el.batchExprError) return;
    el.batchExprError.classList.add('hidden');
    if (el.batchExprErrorText) el.batchExprErrorText.textContent = '';
    if (el.batchErrorRetryRow) el.batchErrorRetryRow.classList.add('hidden');
    if (el.batchRawErrorDetails) {
      el.batchRawErrorDetails.classList.add('hidden');
      el.batchRawErrorDetails.open = false;
    }
    if (el.batchRawErrorPre) el.batchRawErrorPre.textContent = '';
    if (el.batchTitleFallbackBox) el.batchTitleFallbackBox.classList.add('hidden');
    if (el.batchTitleFallbackMeta) el.batchTitleFallbackMeta.textContent = '';
    pendingTitleFallbackMeta = null;
  }

  function showBatchError(msg, titleFallback = null, { canRetry = false, rawSnippet = '' } = {}) {
    if (!el.batchExprError) return;
    if (el.batchExprErrorText) el.batchExprErrorText.textContent = msg;
    el.batchExprError.classList.remove('hidden');

    if (el.batchErrorRetryRow) {
      el.batchErrorRetryRow.classList.toggle('hidden', !canRetry);
    }

    if (el.batchRawErrorDetails && el.batchRawErrorPre) {
      const snippet = String(rawSnippet || '').trim();
      if (snippet) {
        el.batchRawErrorPre.textContent = snippet;
        el.batchRawErrorDetails.classList.remove('hidden');
        el.batchRawErrorDetails.open = false;
      } else {
        el.batchRawErrorPre.textContent = '';
        el.batchRawErrorDetails.classList.add('hidden');
      }
    }

    if (titleFallback && titleFallback.title && el.batchTitleFallbackBox) {
      pendingTitleFallbackMeta = titleFallback;
      if (el.batchTitleFallbackMeta) {
        const authorPart = titleFallback.author ? ` · ${titleFallback.author}` : '';
        el.batchTitleFallbackMeta.textContent = `📺 감지된 영상: "${titleFallback.title}"${authorPart}`;
      }
      el.batchTitleFallbackBox.classList.remove('hidden');
    } else if (el.batchTitleFallbackBox) {
      pendingTitleFallbackMeta = null;
      el.batchTitleFallbackBox.classList.add('hidden');
    }
  }

  function setBatchStep(stepNum) {
    const isStep2 = stepNum === 2;
    if (el.batchExprStep1) el.batchExprStep1.classList.toggle('hidden', isStep2);
    if (el.batchExprStep2) el.batchExprStep2.classList.toggle('hidden', !isStep2);
    if (el.batchStepPill1) {
      el.batchStepPill1.classList.toggle('active', !isStep2);
      el.batchStepPill1.classList.toggle('done', isStep2);
    }
    if (el.batchStepPill2) {
      el.batchStepPill2.classList.toggle('active', isStep2);
      el.batchStepPill2.classList.remove('done');
    }
    const modalCard = el.addExprModal && el.addExprModal.querySelector('.modal-card');
    if (modalCard) modalCard.scrollTop = 0;
  }

  function renderBatchStep1Banner() {
    if (!el.batchExprAiStatus) return;
    const saved = Storage.loadState();
    const validation =
      Evaluator && Evaluator.validateAiConfig
        ? Evaluator.validateAiConfig(saved.aiConfig)
        : { valid: true, provider: 'builtin', apiKey: '' };

    el.batchExprAiStatus.classList.remove('ai-active', 'ai-error');

    if (validation.apiKey && (validation.provider === 'gemini' || validation.provider === 'openai')) {
      const aiName =
        validation.provider === 'gemini'
          ? 'Google Gemini (키 기반 자동 모델 선택)'
          : 'OpenAI';
      el.batchExprAiStatus.classList.add('ai-active');
      el.batchExprAiStatus.textContent = `🤖 ${aiName} 연결됨 · 영상 자막 또는 영문 본문에서 실제 원어민 숙어·구동사를 자동 추출해 체크리스트로 보여드려요.`;
      return;
    }

    el.batchExprAiStatus.classList.add('ai-error');
    el.batchExprAiStatus.textContent =
      '⚠️ 링크/스크립트 일괄 추출에는 Gemini 또는 OpenAI API 키가 필요합니다. 상단 ⚙️ 설정에서 API 키를 먼저 입력해 주세요.';
  }

  function setAddExprMode(mode) {
    addModalMode = mode === 'batch' ? 'batch' : mode === 'excel' ? 'excel' : 'single';
    const isSingle = addModalMode === 'single';
    const isBatch = addModalMode === 'batch';
    const isExcel = addModalMode === 'excel';
    if (el.addExprSinglePane) el.addExprSinglePane.classList.toggle('hidden', !isSingle);
    if (el.addExprBatchPane) el.addExprBatchPane.classList.toggle('hidden', !isBatch);
    if (el.addExprExcelPane) el.addExprExcelPane.classList.toggle('hidden', !isExcel);
    if (el.addModeSingleBtn) el.addModeSingleBtn.classList.toggle('active', isSingle);
    if (el.addModeBatchBtn) el.addModeBatchBtn.classList.toggle('active', isBatch);
    if (el.addModeExcelBtn) el.addModeExcelBtn.classList.toggle('active', isExcel);

    if (isBatch) {
      renderBatchStep1Banner();
    } else if (isSingle) {
      renderAddExprStep1Banner();
    }
  }

  function hideAddExprApiError() {
    if (!el.addExprApiError) return;
    el.addExprApiError.classList.add('hidden');
    if (el.addExprApiErrorText) el.addExprApiErrorText.textContent = '';
  }

  function showAddExprApiError(msg) {
    if (!el.addExprApiError) return;
    if (el.addExprApiErrorText) el.addExprApiErrorText.textContent = msg;
    el.addExprApiError.classList.remove('hidden');
  }

  function updateTagPresetActive(val) {
    if (!el.tagPresetChips) return;
    const trimmed = String(val || '').trim();
    el.tagPresetChips.forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.tagPreset === trimmed);
    });
  }

  function setAddExprStep(stepNum) {
    const isStep2 = stepNum === 2;
    if (el.addExprStep1) el.addExprStep1.classList.toggle('hidden', isStep2);
    if (el.addExprStep2) el.addExprStep2.classList.toggle('hidden', !isStep2);

    if (el.stepPill1) {
      el.stepPill1.classList.toggle('active', !isStep2);
      el.stepPill1.classList.toggle('done', isStep2);
    }
    if (el.stepPill2) {
      el.stepPill2.classList.toggle('active', isStep2);
      el.stepPill2.classList.remove('done');
    }

    const modalCard = el.addExprModal && el.addExprModal.querySelector('.modal-card');
    if (modalCard) modalCard.scrollTop = 0;
  }

  function renderAddExprStep1Banner() {
    if (!el.addExprAiStatus) return;
    const saved = Storage.loadState();
    const validation =
      Evaluator && Evaluator.validateAiConfig
        ? Evaluator.validateAiConfig(saved.aiConfig)
        : { valid: true, provider: 'builtin', apiKey: '' };

    el.addExprAiStatus.classList.remove('ai-active', 'ai-error');

    if (validation.apiKey && (validation.provider === 'gemini' || validation.provider === 'openai')) {
      const aiName =
        validation.provider === 'gemini'
          ? 'Google Gemini (키 기반 자동 모델 선택)'
          : 'OpenAI';
      el.addExprAiStatus.classList.add('ai-active');
      el.addExprAiStatus.textContent = `🤖 ${aiName} 연결됨 · [✨ 초안 생성]으로 실제 원어민 예문 초안을 먼저 확인·수정한 뒤 저장합니다. (기존 공용 표현을 입력하면 AI로 다시 생성해 덮어쓸 수 있어요.)`;
      if (el.addExprManualDetails) el.addExprManualDetails.open = false;
      return;
    }

    if (!validation.valid) {
      el.addExprAiStatus.classList.add('ai-error');
      el.addExprAiStatus.textContent = `⚠️ ${validation.message}`;
      if (el.addExprManualDetails) el.addExprManualDetails.open = true;
      return;
    }

    el.addExprAiStatus.textContent =
      '🧩 API 키 미설정 (폴백 템플릿 모드) · 키가 비어 있을 때만 기본 템플릿을 사용합니다. (⚙️ 설정에서 Gemini/OpenAI 키 입력 시 AI 자동 생성)';
    if (el.addExprManualDetails) el.addExprManualDetails.open = true;
  }

  function openAddExprModal() {
    if (!el.addExprModal) return;
    pendingDraftInput = null;
    pendingDraftResult = null;
    pendingOverwriteItem = null;
    batchLastParams = null;
    batchDraftItems = [];
    hideAddExprApiError();
    hideBatchError();
    if (el.addExprForm) el.addExprForm.reset();
    if (el.batchExtractForm) el.batchExtractForm.reset();
    if (el.addExprLevel) el.addExprLevel.value = 'intermediate';
    if (el.addExprTag) el.addExprTag.value = '일상';
    if (el.addExprBookmarkCheck) el.addExprBookmarkCheck.checked = false;
    if (el.batchExtractCount) el.batchExtractCount.value = 'all';
    if (el.batchDefaultTag) el.batchDefaultTag.value = '유튜브';
    if (el.batchBookmarkCheck) el.batchBookmarkCheck.checked = false;
    if (el.excelFileInput) el.excelFileInput.value = '';
    if (el.excelParseStatus) {
      el.excelParseStatus.textContent = '';
      el.excelParseStatus.classList.add('hidden');
    }
    updateTagPresetActive('일상');
    renderAddExprStep1Banner();
    renderBatchStep1Banner();
    setAddExprStep(1);
    setBatchStep(1);
    setAddExprMode('single');

    el.addExprModal.classList.add('open');
    if (el.addExprWord) {
      setTimeout(() => el.addExprWord.focus(), 40);
    }
  }

  function closeAddExprModal() {
    if (el.addExprModal) el.addExprModal.classList.remove('open');
  }

  function populateDraftPreview(genResult) {
    const d = genResult.data;
    if (el.draftPreviewWord) el.draftPreviewWord.textContent = d.expression || '';
    if (el.draftEditIpa) el.draftEditIpa.value = d.ipa || '';
    if (el.draftEditMeaning) el.draftEditMeaning.value = d.meaning || '';
    if (el.draftEditKonglish) el.draftEditKonglish.value = d.konglish || '';
    if (el.draftEditLevel) {
      el.draftEditLevel.value = d.level === 'beginner' ? 'beginner' : 'intermediate';
    }
    if (el.draftEditTag) el.draftEditTag.value = d.contextTag || '일상';
    if (el.draftEditCasual) el.draftEditCasual.value = (d.examples && d.examples.casual) || '';
    if (el.draftEditTextbook) {
      el.draftEditTextbook.value = (d.examples && d.examples.textbook) || '';
    }
    if (el.draftEditPrompt1) el.draftEditPrompt1.value = (d.prompts && d.prompts[0]) || '';
    if (el.draftEditPrompt2) el.draftEditPrompt2.value = (d.prompts && d.prompts[1]) || '';
    if (el.draftEditHangul) {
      el.draftEditHangul.value = (d.pronunciation && d.pronunciation.hangul) || '';
    }
    if (el.draftEditPronTip) {
      el.draftEditPronTip.value = (d.pronunciation && d.pronunciation.tip) || '';
    }
    if (el.draftEditContextDesc) el.draftEditContextDesc.value = d.contextDesc || '';

    if (el.draftSourceBanner) {
      el.draftSourceBanner.classList.remove('is-ai', 'is-fallback', 'is-error');
    }
    if (el.draftModeBadge) {
      el.draftModeBadge.classList.remove('is-ai', 'is-fallback', 'is-error');
    }
    if (el.draftPreviewCard) {
      el.draftPreviewCard.classList.remove('is-fallback-card', 'is-error-card');
    }

    const overwriteNotice = pendingOverwriteItem
      ? ` · ♻️ 기존 공용 DB 표현(${pendingOverwriteItem.no}) 덮어쓰기 모드`
      : '';

    if (el.confirmSaveDraftBtn) {
      el.confirmSaveDraftBtn.textContent = pendingOverwriteItem
        ? '✅ 이상 없음 · 기존 공용 DB 덮어쓰기'
        : '✅ 이상 없음 · DB에 저장';
    }

    if (genResult.mode === 'gemini' || genResult.mode === 'openai') {
      const aiName = genResult.mode === 'gemini' ? 'Google Gemini' : 'OpenAI';
      const modelInfo = genResult.model ? ` (${genResult.model})` : '';
      if (el.draftSourceBanner) {
        el.draftSourceBanner.classList.add('is-ai');
        el.draftSourceBanner.textContent = `🤖 ${aiName}${modelInfo} AI가 생성한 초안입니다${overwriteNotice}. 내용을 확인·수정한 뒤 저장 버튼을 눌러 주세요.`;
      }
      if (el.draftModeBadge) {
        el.draftModeBadge.classList.add('is-ai');
        el.draftModeBadge.textContent = `🤖 ${aiName}${modelInfo}`;
      }
      return;
    }

    // Fallback (only when API key is empty OR user explicitly clicked manual fallback button)
    const fallbackReasonText =
      genResult.fallbackType === 'manual_fallback'
        ? '✍️ 직접 입력/폴백 템플릿 초안입니다(AI 미사용)'
        : '🧩 API 키가 비어 있어 기본 폴백 템플릿으로 생성된 초안입니다(AI 미사용)';
    if (el.draftSourceBanner) {
      el.draftSourceBanner.classList.add('is-fallback');
      el.draftSourceBanner.textContent = `${fallbackReasonText}${overwriteNotice}. 뜻·예문·프롬프트를 직접 수정한 뒤 저장하세요.`;
    }
    if (el.draftModeBadge) {
      el.draftModeBadge.classList.add('is-fallback');
      el.draftModeBadge.textContent = '🧩 폴백 템플릿 (직접 수정)';
    }
    if (el.draftPreviewCard) el.draftPreviewCard.classList.add('is-fallback-card');
  }

  async function runDraftGeneration(input, { forceFallback = false, fromStep2 = false } = {}) {
    hideAddExprApiError();
    const saved = Storage.loadState();
    const hasApiKey = Boolean(
      Evaluator && Evaluator.cleanApiKey
        ? Evaluator.cleanApiKey(saved.aiConfig && saved.aiConfig.apiKey)
        : (saved.aiConfig && saved.aiConfig.apiKey || '').trim()
    );
    const willCallAi = !forceFallback && hasApiKey;

    if (el.submitAddExprBtn) {
      el.submitAddExprBtn.disabled = true;
      el.submitAddExprBtn.textContent = willCallAi
        ? '🤖 AI 초안 생성 중...'
        : '🧩 초안 생성 중...';
    }
    if (el.regenerateDraftBtn) {
      el.regenerateDraftBtn.disabled = true;
      el.regenerateDraftBtn.textContent = '⏳ AI 생성 중...';
    }
    if (el.confirmSaveDraftBtn) {
      el.confirmSaveDraftBtn.disabled = true;
    }

    pendingDraftInput = { ...input };

    try {
      const genResult = await Evaluator.generateExpressionData(input, saved.aiConfig, {
        forceFallback
      });
      pendingDraftResult = genResult;

      populateDraftPreview(genResult);
      setAddExprStep(2);

      if (genResult.mode === 'gemini' || genResult.mode === 'openai') {
        showToast(
          `✨ ${genResult.model || 'AI'} 초안이 생성되었어요! 확인 후 [DB에 저장]을 눌러 주세요.`
        );
      } else {
        showToast('🧩 기본 폴백 초안을 열었어요. 뜻과 예문을 수정한 뒤 저장해 주세요.');
      }
    } catch (err) {
      // Strict No-Silent-Fallback: expose HTTP status & error body directly!
      const errMsg = err && err.message ? err.message : 'AI 초안 생성 중 오류가 발생했습니다.';
      showToast(errMsg, 5500);

      if (fromStep2 && el.draftSourceBanner) {
        el.draftSourceBanner.classList.remove('is-ai', 'is-fallback');
        el.draftSourceBanner.classList.add('is-error');
        el.draftSourceBanner.textContent = `❌ ${errMsg}`;
        if (el.draftModeBadge) {
          el.draftModeBadge.classList.remove('is-ai', 'is-fallback');
          el.draftModeBadge.classList.add('is-error');
          el.draftModeBadge.textContent = err.httpStatus
            ? `⚠️ AI 오류 (${err.httpStatus})`
            : '⚠️ AI 오류';
        }
        if (el.draftPreviewCard) el.draftPreviewCard.classList.add('is-error-card');
      } else {
        showAddExprApiError(`❌ ${errMsg}`);
      }
    } finally {
      if (el.submitAddExprBtn) {
        el.submitAddExprBtn.disabled = false;
        el.submitAddExprBtn.textContent = '✨ 초안 생성';
      }
      if (el.regenerateDraftBtn) {
        el.regenerateDraftBtn.disabled = false;
        el.regenerateDraftBtn.textContent = '🔄 AI로 다시 생성';
      }
      if (el.confirmSaveDraftBtn) {
        el.confirmSaveDraftBtn.disabled = false;
      }
    }
  }

  async function handleGenerateDraftSubmit(e) {
    e.preventDefault();
    const word = String(el.addExprWord ? el.addExprWord.value : '').trim();
    if (!word) {
      showToast('단어 또는 숙어를 입력해 주세요.');
      if (el.addExprWord) el.addExprWord.focus();
      return;
    }

    const lowerWord = word.toLowerCase();
    const existsInBase = baseExpressions.some(
      (item) => String(item.expression || '').trim().toLowerCase() === lowerWord
    );
    if (existsInBase) {
      showToast(`"${word}" 표현은 기본 60개 학습 목록에 이미 있어요!`);
      if (el.addExprWord) el.addExprWord.focus();
      return;
    }

    const existingCustom = sharedExpressions.find(
      (item) => String(item.expression || '').trim().toLowerCase() === lowerWord
    );
    pendingOverwriteItem = existingCustom || null;
    if (pendingOverwriteItem) {
      showToast(`♻️ 기존 공용 표현 "${word}"을(를) 새 초안으로 덮어쓸 수 있어요.`);
    }

    const input = {
      expression: word,
      meaning: String(el.addExprMeaning ? el.addExprMeaning.value : '').trim(),
      level: el.addExprLevel && el.addExprLevel.value === 'beginner' ? 'beginner' : 'intermediate',
      contextTag: String(el.addExprTag ? el.addExprTag.value : '').trim() || '일상',
      casualExample: String(el.addExprCasual ? el.addExprCasual.value : '').trim(),
      textbookExample: String(el.addExprTextbook ? el.addExprTextbook.value : '').trim(),
      konglish: String(el.addExprKonglish ? el.addExprKonglish.value : '').trim()
    };

    await runDraftGeneration(input, { forceFallback: false, fromStep2: false });
  }

  async function handleRegenerateDraft() {
    if (!pendingDraftInput) return;
    const nextInput = {
      ...pendingDraftInput,
      level: el.draftEditLevel && el.draftEditLevel.value === 'beginner' ? 'beginner' : 'intermediate',
      contextTag: String(el.draftEditTag ? el.draftEditTag.value : '').trim() || pendingDraftInput.contextTag
    };
    await runDraftGeneration(nextInput, { forceFallback: false, fromStep2: true });
  }

  async function handleConfirmSaveDraft() {
    if (!pendingDraftResult || !pendingDraftResult.data) return;

    const baseData = pendingDraftResult.data;
    const expression = String(baseData.expression || '').trim();
    const meaning = String(el.draftEditMeaning ? el.draftEditMeaning.value : '').trim();
    if (!expression) {
      showToast('표현을 확인할 수 없어요. 다시 시도해 주세요.');
      return;
    }
    if (!meaning) {
      showToast('뜻을 입력해 주세요.');
      if (el.draftEditMeaning) el.draftEditMeaning.focus();
      return;
    }

    const lowerExpr = expression.toLowerCase();
    const existsInBase = baseExpressions.some(
      (item) => String(item.expression || '').trim().toLowerCase() === lowerExpr
    );
    if (existsInBase) {
      showToast(`"${expression}" 표현은 기본 목록에 이미 있어요!`);
      return;
    }

    const existingCustom =
      pendingOverwriteItem ||
      sharedExpressions.find(
        (item) => String(item.expression || '').trim().toLowerCase() === lowerExpr
      );

    const level =
      el.draftEditLevel && el.draftEditLevel.value === 'beginner' ? 'beginner' : 'intermediate';
    const contextTag = String(el.draftEditTag ? el.draftEditTag.value : '').trim() || '일상';
    const ipa = String(el.draftEditIpa ? el.draftEditIpa.value : '').trim();
    const konglish = String(el.draftEditKonglish ? el.draftEditKonglish.value : '').trim() || '-';
    const casual =
      String(el.draftEditCasual ? el.draftEditCasual.value : '').trim() ||
      (baseData.examples && baseData.examples.casual) ||
      `I often use "${expression}" in daily conversations.`;
    const textbook =
      String(el.draftEditTextbook ? el.draftEditTextbook.value : '').trim() || casual;
    const prompt1 =
      String(el.draftEditPrompt1 ? el.draftEditPrompt1.value : '').trim() ||
      (baseData.prompts && baseData.prompts[0]) ||
      `${contextTag} 상황에서 "${meaning}"의 뜻으로 말해보세요.`;
    const prompt2 =
      String(el.draftEditPrompt2 ? el.draftEditPrompt2.value : '').trim() ||
      (baseData.prompts && baseData.prompts[1]) ||
      prompt1;
    const hangul =
      String(el.draftEditHangul ? el.draftEditHangul.value : '').trim() || expression;
    const pronTip =
      String(el.draftEditPronTip ? el.draftEditPronTip.value : '').trim() ||
      (baseData.pronunciation && baseData.pronunciation.tip) ||
      '원어민 TTS와 YouGlish 링크로 강세와 연음을 따라 말해 보세요.';
    const contextDesc =
      String(el.draftEditContextDesc ? el.draftEditContextDesc.value : '').trim() ||
      `${contextTag} 상황에서 자주 쓰이는 실전 표현이에요.`;
    const shouldBookmark = Boolean(el.addExprBookmarkCheck && el.addExprBookmarkCheck.checked);

    if (el.confirmSaveDraftBtn) {
      el.confirmSaveDraftBtn.disabled = true;
      el.confirmSaveDraftBtn.textContent = '☁️ DB에 저장 중...';
    }
    if (el.regenerateDraftBtn) el.regenerateDraftBtn.disabled = true;
    if (el.backToStep1Btn) el.backToStep1Btn.disabled = true;

    try {
      const createdBy = Storage.getActiveUser() || '익명';
      const customId = existingCustom
        ? existingCustom.id
        : `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const customNo = existingCustom
        ? existingCustom.no
        : `C${String(sharedExpressions.length + 1).padStart(2, '0')}`;
      const mergedKeywords = Array.from(
        new Set([
          expression.toLowerCase(),
          ...(Array.isArray(baseData.keywords) ? baseData.keywords : [])
        ])
      ).filter(Boolean);

      const exprObj = {
        id: customId,
        no: customNo,
        level,
        expression,
        ipa,
        meaning,
        konglish,
        contextTag,
        contextDesc,
        prompts: [prompt1, prompt2],
        examples: {
          casual,
          textbook,
          casualAlt: (baseData.examples && baseData.examples.casualAlt) || textbook || casual
        },
        pronunciation: {
          hangul,
          tip: pronTip,
          ...(baseData.pronunciation && Array.isArray(baseData.pronunciation.visual)
            ? { visual: baseData.pronunciation.visual }
            : {})
        },
        grammarNote:
          baseData.grammarNote ||
          `"${expression}"은(는) "${meaning}"의 뜻으로 원어민이 자주 사용하는 표현입니다.`,
        keywords: mergedKeywords,
        isCustom: true,
        createdBy,
        _overwrite: Boolean(existingCustom)
      };

      const addRes = await Storage.addSharedExpression(exprObj, createdBy);
      if (!addRes.ok) {
        showToast(`DB 저장 실패: ${addRes.error || '알 수 없는 오류'}`, 4000);
        return;
      }

      sharedExpressions = addRes.expressions || Storage.getCachedSharedExpressions();

      if (shouldBookmark && addRes.expression && addRes.expression.id) {
        Storage.toggleBookmark(addRes.expression.id, true);
      }

      updateHeaderStats();
      updateSyncTimeLabel();
      if (el.bookmarksModal && el.bookmarksModal.classList.contains('open')) {
        openBookmarksModal();
      }
      pendingDraftInput = null;
      pendingDraftResult = null;
      pendingOverwriteItem = null;
      closeAddExprModal();

      const totalCount = getAllExpressions().length;
      if (!addRes.synced) {
        showToast(
          `💾 "${addRes.expression.expression}" 로컬 캐시에 저장 완료 (오프라인 · 총 ${totalCount}개)`
        );
      } else if (existingCustom) {
        showToast(
          `♻️ "${addRes.expression.expression}" 공용 DB 덮어쓰기 완료! (총 ${totalCount}개 표현)`
        );
      } else {
        showToast(
          `✅ "${addRes.expression.expression}" 공용 DB 저장 완료! (총 ${totalCount}개 표현)`
        );
      }
    } finally {
      if (el.confirmSaveDraftBtn) {
        el.confirmSaveDraftBtn.disabled = false;
        el.confirmSaveDraftBtn.textContent = '✅ 이상 없음 · DB에 저장';
      }
      if (el.regenerateDraftBtn) el.regenerateDraftBtn.disabled = false;
      if (el.backToStep1Btn) el.backToStep1Btn.disabled = false;
    }
  }

  function updateBatchSelectedCounter() {
    const total = batchDraftItems.length;
    const selected = batchDraftItems.filter((item) => item._checked).length;
    const needsAiCount = batchDraftItems.filter(
      (item) =>
        !String(item.meaning || '').trim() ||
        !String((item.examples && item.examples.casual) || '').trim()
    ).length;

    if (el.batchSelectedCount) {
      el.batchSelectedCount.textContent = `${selected} / ${total}개 선택됨`;
    }
    if (el.batchSelectAllCheck) {
      el.batchSelectAllCheck.checked = total > 0 && selected === total;
      el.batchSelectAllCheck.indeterminate = selected > 0 && selected < total;
    }
    if (el.batchAiFillBtn) {
      el.batchAiFillBtn.classList.toggle('hidden', needsAiCount === 0);
      if (needsAiCount > 0) {
        el.batchAiFillBtn.textContent = `✨ 빈 칸만 AI 자동 채우기 (${needsAiCount}개)`;
      }
    }
    if (el.confirmBatchSaveBtn) {
      el.confirmBatchSaveBtn.disabled = selected === 0;
      el.confirmBatchSaveBtn.textContent =
        selected > 0
          ? `✅ 선택한 표현 ${selected}개 DB에 일괄 저장`
          : '✅ 선택한 표현 DB에 일괄 저장';
    }
  }

  function getExpressionDuplicateStatus(exprText) {
    const lower = String(exprText || '').trim().toLowerCase();
    if (!lower) return 'none';
    if (
      baseExpressions.some(
        (b) => String(b.expression || '').trim().toLowerCase() === lower
      )
    ) {
      return 'base';
    }
    if (
      sharedExpressions.some(
        (s) => String(s.expression || '').trim().toLowerCase() === lower
      )
    ) {
      return 'custom';
    }
    return 'none';
  }

  function renderBatchDraftList() {
    if (!el.batchDraftList) return;
    if (!batchDraftItems.length) {
      el.batchDraftList.innerHTML =
        '<p style="color:var(--muted);font-size:13px;padding:14px 4px;">남아 있는 추출 표현이 없어요. [← 입력 수정] 또는 [🔄 다시 추출]을 눌러 보세요.</p>';
      updateBatchSelectedCounter();
      return;
    }

    el.batchDraftList.innerHTML = batchDraftItems
      .map((item, idx) => {
        const dup = getExpressionDuplicateStatus(item.expression);
        const dupBadge =
          dup === 'base'
            ? '<span class="batch-dup-badge is-base">기본 60개에 이미 있음</span>'
            : dup === 'custom'
            ? '<span class="batch-dup-badge">♻️ 기존 공용 덮어쓰기</span>'
            : '';
        const estimateBadge = item.isTitleEstimated
          ? '<span class="batch-estimate-badge">[제목 기반 추정]</span>'
          : '';
        const safeSource = isSafeHttpUrl(item.sourceUrl) ? item.sourceUrl : '';

        return `
          <div class="batch-item-card ${item._checked ? '' : 'is-unchecked'}" data-batch-idx="${idx}">
            <div class="batch-item-head">
              <div class="batch-item-head-left">
                <input type="checkbox" class="batch-item-check" data-batch-check="${idx}" ${item._checked ? 'checked' : ''} aria-label="항목 선택" />
                <span class="batch-item-num">#${idx + 1}</span>
                ${estimateBadge}
                ${dupBadge}
                ${
                  safeSource
                    ? `<a class="ext-link" style="padding:2px 7px;font-size:10.5px;" href="${escapeHtml(safeSource)}" target="_blank" rel="noopener noreferrer">🔗 출처 ↗</a>`
                    : ''
                }
              </div>
              <button type="button" class="batch-remove-btn" data-batch-remove="${idx}">🗑️ 삭제</button>
            </div>

            ${
              item.sourceQuote
                ? `<div class="batch-source-quote">💬 원문: “${escapeHtml(item.sourceQuote)}”</div>`
                : ''
            }

            <div class="batch-fields-grid">
              <input type="text" class="batch-mini-input" data-batch-field="expression" data-idx="${idx}" value="${escapeHtml(item.expression)}" placeholder="단어/숙어" aria-label="표현" />
              <input type="text" class="batch-mini-input" data-batch-field="meaning" data-idx="${idx}" value="${escapeHtml(item.meaning)}" placeholder="한국어 뜻" aria-label="뜻" />
            </div>

            <div class="batch-fields-grid compact">
              <select class="batch-mini-select" data-batch-field="level" data-idx="${idx}" aria-label="난이도">
                <option value="beginner" ${item.level === 'beginner' ? 'selected' : ''}>기초</option>
                <option value="intermediate" ${item.level !== 'beginner' ? 'selected' : ''}>중급</option>
              </select>
              <input type="text" class="batch-mini-input" data-batch-field="contextTag" data-idx="${idx}" value="${escapeHtml(item.contextTag)}" placeholder="태그 (예: 유튜브, 뉴스/CNN)" aria-label="태그" />
            </div>

            <input
              type="text"
              class="batch-mini-input"
              data-batch-field="casual"
              data-idx="${idx}"
              value="${escapeHtml((item.examples && item.examples.casual) || '')}"
              placeholder="구어체 예문 (casual)"
              aria-label="구어체 예문"
            />

            <div class="batch-item-meta-preview">
              ${item.ipa ? `<span>${escapeHtml(item.ipa)}</span> · ` : ''}
              <span>콩글리시: ${escapeHtml(item.konglish || '-')} ❌</span>
              ${
                item.pronunciation && item.pronunciation.hangul
                  ? ` · <span>[${escapeHtml(item.pronunciation.hangul)}]</span>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    el.batchDraftList.querySelectorAll('[data-batch-check]').forEach((cb) => {
      cb.addEventListener('change', (e) => {
        const idx = Number(e.target.dataset.batchCheck);
        if (!batchDraftItems[idx]) return;
        batchDraftItems[idx]._checked = e.target.checked;
        const card = el.batchDraftList.querySelector(`[data-batch-idx="${idx}"]`);
        if (card) card.classList.toggle('is-unchecked', !e.target.checked);
        updateBatchSelectedCounter();
      });
    });

    el.batchDraftList.querySelectorAll('[data-batch-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.batchRemove);
        batchDraftItems.splice(idx, 1);
        renderBatchDraftList();
      });
    });

    el.batchDraftList.querySelectorAll('[data-batch-field]').forEach((input) => {
      const eventName = input.tagName === 'SELECT' ? 'change' : 'input';
      input.addEventListener(eventName, (e) => {
        const idx = Number(e.target.dataset.idx);
        const field = e.target.dataset.batchField;
        const target = batchDraftItems[idx];
        if (!target) return;
        if (field === 'casual') {
          target.examples = { ...(target.examples || {}), casual: e.target.value };
        } else {
          target[field] = e.target.value;
        }
      });
    });

    updateBatchSelectedCounter();
  }

  async function runBatchTitleEstimation(meta, { fromStep2 = false } = {}) {
    hideBatchError();
    const saved = Storage.loadState();
    const apiKey =
      Evaluator && Evaluator.cleanApiKey
        ? Evaluator.cleanApiKey(saved.aiConfig && saved.aiConfig.apiKey)
        : String((saved.aiConfig && saved.aiConfig.apiKey) || '').trim();

    if (!apiKey) {
      const msg =
        '제목 기반 추정을 사용하려면 ⚙️ 설정에서 Gemini 또는 OpenAI API 키를 먼저 입력해 주세요.';
      showBatchError(`⚠️ ${msg}`);
      showToast(`⚠️ ${msg}`, 4500);
      return;
    }

    if (el.runTitleEstimateBtn) {
      el.runTitleEstimateBtn.disabled = true;
      el.runTitleEstimateBtn.textContent = '🤖 제목 기반 추정 중...';
    }
    if (el.startBatchExtractBtn) {
      el.startBatchExtractBtn.disabled = true;
      el.startBatchExtractBtn.textContent = '🤖 제목 기반 추정 중...';
    }
    if (el.batchRegenerateBtn) {
      el.batchRegenerateBtn.disabled = true;
      el.batchRegenerateBtn.textContent = '⏳ 추정 중...';
    }
    if (el.confirmBatchSaveBtn) el.confirmBatchSaveBtn.disabled = true;

    try {
      const extracted = await Evaluator.extractExpressionsFromTitle(
        {
          title: meta.title,
          author: meta.author || '',
          count: meta.count || 5,
          defaultTag: meta.defaultTag || '유튜브',
          sourceUrl: meta.url || ''
        },
        saved.aiConfig
      );

      batchLastParams = {
        ...meta,
        isTitleEstimateMode: true
      };

      batchDraftItems = extracted.items.map((item) => {
        const dup = getExpressionDuplicateStatus(item.expression);
        return {
          ...item,
          isTitleEstimated: true,
          _checked: dup !== 'base'
        };
      });

      const aiName = extracted.mode === 'gemini' ? 'Google Gemini' : 'OpenAI';
      const modelLabel = extracted.model ? ` (${extracted.model})` : '';
      const recoverPart =
        extracted.recovered && extracted.recoveryNote ? ` · 🛠️ ${extracted.recoveryNote}` : '';
      if (el.batchPreviewBanner) {
        el.batchPreviewBanner.classList.remove('is-ai', 'is-error');
        el.batchPreviewBanner.classList.add('is-fallback');
        el.batchPreviewBanner.textContent = `🎬 [제목 기반 추정 모드] ${aiName}${modelLabel} · 자막 대신 영상 제목("${meta.title}") 맥락을 바탕으로 ${batchDraftItems.length}개 표현을 추정했어요${recoverPart}. 실제 자막이 아니므로 확인·수정 후 저장하세요.`;
      }

      renderBatchDraftList();
      setBatchStep(2);
      showToast(`🎬 [제목 기반 추정] ${batchDraftItems.length}개 표현을 생성했어요!`);
    } catch (err) {
      const errMsg = err && err.message ? err.message : '제목 기반 추정 중 오류가 발생했습니다.';
      const rawSnippet = (err && (err.rawSnippet || err.rawBody)) || '';
      batchRetryParams = { ...meta, isTitleEstimateMode: true };
      showToast(errMsg, 5500);
      if (fromStep2 && el.batchPreviewBanner) {
        el.batchPreviewBanner.classList.remove('is-ai', 'is-fallback');
        el.batchPreviewBanner.classList.add('is-error');
        el.batchPreviewBanner.textContent = `❌ ${errMsg}`;
      } else {
        showBatchError(`❌ ${errMsg}`, meta, { canRetry: true, rawSnippet });
      }
    } finally {
      if (el.runTitleEstimateBtn) {
        el.runTitleEstimateBtn.disabled = false;
        el.runTitleEstimateBtn.textContent = '🎬 제목 기반으로 표현 추정하기';
      }
      if (el.startBatchExtractBtn) {
        el.startBatchExtractBtn.disabled = false;
        el.startBatchExtractBtn.textContent = '✨ 표현 일괄 추출';
      }
      if (el.batchRegenerateBtn) {
        el.batchRegenerateBtn.disabled = false;
        el.batchRegenerateBtn.textContent = '🔄 다시 추출';
      }
      updateBatchSelectedCounter();
    }
  }

  async function runBatchExtraction(params, { fromStep2 = false } = {}) {
    if (params && params.isTitleEstimateMode) {
      await runBatchTitleEstimation(params, { fromStep2 });
      return;
    }

    hideBatchError();
    const saved = Storage.loadState();
    const apiKey =
      Evaluator && Evaluator.cleanApiKey
        ? Evaluator.cleanApiKey(saved.aiConfig && saved.aiConfig.apiKey)
        : String((saved.aiConfig && saved.aiConfig.apiKey) || '').trim();

    if (!apiKey) {
      const msg =
        '링크/스크립트 일괄 추출을 사용하려면 ⚙️ 설정에서 Gemini 또는 OpenAI API 키를 먼저 입력해 주세요.';
      showBatchError(`⚠️ ${msg}`);
      showToast(`⚠️ ${msg}`, 4500);
      return;
    }

    if (el.startBatchExtractBtn) {
      el.startBatchExtractBtn.disabled = true;
      el.startBatchExtractBtn.textContent = '🔍 콘텐츠 확인 중...';
    }
    if (el.batchRegenerateBtn) {
      el.batchRegenerateBtn.disabled = true;
      el.batchRegenerateBtn.textContent = '⏳ 추출 중...';
    }
    if (el.confirmBatchSaveBtn) el.confirmBatchSaveBtn.disabled = true;

    try {
      const rawTranscript = String(params.transcript || '').trim();
      let textToAnalyze = '';
      let sourceTitle = String(params.sourceTitle || '').trim();
      let autoFetchedSource = '';
      const sourceUrl = String(params.url || '').trim();

      if (rawTranscript) {
        const lengthCheck = Evaluator.analyzeTranscriptLength(rawTranscript);
        if (lengthCheck.isTooShort) {
          showBatchError(`⚠️ [스크립트 길이 부족] ${lengthCheck.shortErrorMessage}`);
          showToast(
            '영상 제목이 아닌 전체 영어 대사(스크립트)를 붙여넣어 주세요. (유튜브 영상 설명 > 스크립트 표시)',
            4800
          );
          if (el.batchTranscriptInput) el.batchTranscriptInput.focus();
          return;
        }
        textToAnalyze = lengthCheck.cleaned;

        if (
          sourceUrl &&
          !sourceTitle &&
          Storage.parseYouTubeVideoId &&
          Storage.parseYouTubeVideoId(sourceUrl)
        ) {
          const meta = await Storage.fetchYouTubeOembed(sourceUrl);
          if (meta && meta.title) sourceTitle = meta.title;
        }
      } else if (sourceUrl) {
        if (el.startBatchExtractBtn) {
          el.startBatchExtractBtn.textContent = '🌐 유튜브 자막/본문 자동 수집 중...';
        }
        const fetched = await Storage.fetchUrlContent(sourceUrl);
        if (!fetched || !fetched.ok) {
          const errMsg =
            (fetched && fetched.error) || '[자막 없음/차단] 링크에서 텍스트를 가져오지 못했어요.';
          const titleFallback =
            fetched && fetched.isYouTube && fetched.title
              ? {
                  title: fetched.title,
                  author: fetched.author || '',
                  url: sourceUrl,
                  count: params.count,
                  defaultTag: params.defaultTag
                }
              : null;

          showBatchError(`⚠️ ${errMsg}`, titleFallback);
          showToast(errMsg, 5500);
          if (!titleFallback && el.batchTranscriptInput) {
            el.batchTranscriptInput.focus();
          }
          return;
        }

        // Auto-fill textarea so the user can visually inspect the fetched captions/body
        if (el.batchTranscriptInput && fetched.text) {
          el.batchTranscriptInput.value = fetched.text;
        }

        const fetchedCheck = Evaluator.analyzeTranscriptLength(fetched.text);
        if (fetchedCheck.isTooShort) {
          const titleFallback =
            fetched.isYouTube && fetched.title
              ? {
                  title: fetched.title,
                  author: fetched.author || '',
                  url: sourceUrl,
                  count: params.count,
                  defaultTag: params.defaultTag
                }
              : null;
          showBatchError(`⚠️ [자막 길이 부족] ${fetchedCheck.shortErrorMessage}`, titleFallback);
          showToast(
            '영상 제목이 아닌 전체 영어 대사(스크립트)를 붙여넣어 주세요. (유튜브 영상 설명 > 스크립트 표시)',
            4800
          );
          if (!titleFallback && el.batchTranscriptInput) el.batchTranscriptInput.focus();
          return;
        }
        textToAnalyze = fetchedCheck.cleaned;
        sourceTitle = fetched.title || sourceTitle;
        autoFetchedSource = fetched.source || '';
      } else {
        const msg = '유튜브/웹 URL 또는 영어 자막·스크립트를 입력해 주세요.';
        showBatchError(`⚠️ ${msg}`);
        showToast(msg);
        return;
      }

      if (el.startBatchExtractBtn) {
        el.startBatchExtractBtn.textContent = '🤖 AI가 핵심 표현 추출 중...';
      }

      const extracted = await Evaluator.extractExpressionsFromText(
        {
          text: textToAnalyze,
          count: params.count,
          defaultTag: params.defaultTag,
          sourceTitle,
          sourceUrl,
          onProgress: ({ currentChunk, totalChunks, collectedCount }) => {
            const label = `✨ 추출 중... (${currentChunk}/${totalChunks} 구간 · ${collectedCount}개)`;
            if (el.startBatchExtractBtn) el.startBatchExtractBtn.textContent = label;
            if (el.batchRegenerateBtn) el.batchRegenerateBtn.textContent = label;
          }
        },
        saved.aiConfig
      );

      batchLastParams = {
        ...params,
        transcript: textToAnalyze,
        sourceTitle,
        isTitleEstimateMode: false
      };

      batchDraftItems = extracted.items.map((item) => {
        const dup = getExpressionDuplicateStatus(item.expression);
        return {
          ...item,
          isTitleEstimated: false,
          _checked: dup !== 'base'
        };
      });

      const aiName = extracted.mode === 'gemini' ? 'Google Gemini' : 'OpenAI';
      const modelLabel = extracted.model ? ` (${extracted.model})` : '';
      const titlePart = sourceTitle ? ` · 출처: "${sourceTitle}"` : '';
      const autoCaptionPart = autoFetchedSource ? ' (자동 자막 수집 성공)' : '';
      const recoverPart =
        extracted.recovered && extracted.recoveryNote ? ` · 🛠️ ${extracted.recoveryNote}` : '';
      if (el.batchPreviewBanner) {
        el.batchPreviewBanner.classList.remove('is-fallback', 'is-error');
        el.batchPreviewBanner.classList.add('is-ai');
        el.batchPreviewBanner.textContent = `🤖 ${aiName}${modelLabel}에서 ${batchDraftItems.length}개 핵심 표현을 추출했어요${autoCaptionPart}${titlePart}${recoverPart}. 내용을 검토·수정한 뒤 일괄 저장을 눌러 주세요.`;
      }

      renderBatchDraftList();
      setBatchStep(2);
      showToast(
        extracted.recovered
          ? `🛠️ JSON 일부 보정 후 ${batchDraftItems.length}개 표현을 복구했어요!`
          : `✨ ${batchDraftItems.length}개 표현 초안을 추출했어요!`
      );
    } catch (err) {
      const errMsg = err && err.message ? err.message : '[Gemini 응답 오류] 일괄 추출 중 오류가 발생했습니다.';
      const rawSnippet = (err && (err.rawSnippet || err.rawBody)) || '';
      batchRetryParams = { ...params, isTitleEstimateMode: false };
      showToast(errMsg, 5500);
      if (fromStep2 && el.batchPreviewBanner) {
        el.batchPreviewBanner.classList.remove('is-ai', 'is-fallback');
        el.batchPreviewBanner.classList.add('is-error');
        el.batchPreviewBanner.textContent = `❌ ${errMsg}`;
      } else {
        showBatchError(`❌ ${errMsg}`, null, { canRetry: true, rawSnippet });
      }
    } finally {
      if (el.startBatchExtractBtn) {
        el.startBatchExtractBtn.disabled = false;
        el.startBatchExtractBtn.textContent = '✨ 표현 일괄 추출';
      }
      if (el.batchRegenerateBtn) {
        el.batchRegenerateBtn.disabled = false;
        el.batchRegenerateBtn.textContent = '🔄 다시 추출';
      }
      updateBatchSelectedCounter();
    }
  }

  async function handleBatchExtractSubmit(e) {
    e.preventDefault();
    const url = String(el.batchSourceUrl ? el.batchSourceUrl.value : '').trim();
    const transcript = String(el.batchTranscriptInput ? el.batchTranscriptInput.value : '').trim();
    const rawCount = el.batchExtractCount ? el.batchExtractCount.value : 'all';
    const count = rawCount === 'all' ? 'all' : Number(rawCount) || 10;
    const defaultTag = String(el.batchDefaultTag ? el.batchDefaultTag.value : '').trim() || '유튜브';

    await runBatchExtraction({ url, transcript, count, defaultTag, sourceTitle: '' }, { fromStep2: false });
  }

  function downloadExcelCsvTemplate() {
    const csvRows = [
      ['expression', 'meaning', 'level', 'contextTag', 'casual', 'textbook', 'konglish', 'sourceUrl'],
      [
        'head out',
        '지금 출발하다, 자리를 뜨다',
        'beginner',
        '일상',
        "Alright, I'm gonna head out.",
        'We need to head out before traffic gets heavy.',
        'go out',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
      ],
      [
        'on the same page',
        '같은 생각이다, 의견이 일치하다',
        'intermediate',
        '비즈니스',
        '',
        '',
        '',
        ''
      ]
    ];
    const csvContent =
      '\uFEFF' +
      csvRows
        .map((row) =>
          row
            .map((cell) => `"${String(cell || '').replace(/"/g, '""')}"`)
            .join(',')
        )
        .join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'vloglish_expressions_template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('📥 양식 CSV 파일을 다운로드했어요!');
  }

  function normalizeExcelHeaderKey(rawKey) {
    return String(rawKey || '')
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, '');
  }

  function pickExcelCell(rowMap, aliases) {
    for (const alias of aliases) {
      const val = rowMap[normalizeExcelHeaderKey(alias)];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        return String(val).trim();
      }
    }
    return '';
  }

  async function parseExcelOrCsvFile(file) {
    if (!file) return;
    if (!window.XLSX) {
      showToast('엑셀 파서(SheetJS)가 아직 로드되지 않았습니다. 잠시 후 다시 시도해 주세요.', 4000);
      return;
    }

    if (el.excelParseStatus) {
      el.excelParseStatus.classList.remove('hidden', 'is-error');
      el.excelParseStatus.textContent = `⏳ "${file.name}" 파일을 읽는 중...`;
    }

    try {
      const buffer = await file.arrayBuffer();
      const workbook = window.XLSX.read(buffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames && workbook.SheetNames[0];
      if (!firstSheetName) {
        throw new Error('시트를 찾을 수 없습니다.');
      }
      const sheet = workbook.Sheets[firstSheetName];
      const rawRows = window.XLSX.utils.sheet_to_json(sheet, { defval: '' });
      if (!rawRows || !rawRows.length) {
        throw new Error('파일에 데이터 행이 없습니다.');
      }

      const parsedItems = [];
      const seen = new Set();
      let readyCount = 0;
      let needsAiCount = 0;

      for (const rawRow of rawRows) {
        const rowMap = {};
        Object.keys(rawRow).forEach((k) => {
          rowMap[normalizeExcelHeaderKey(k)] = rawRow[k];
        });

        const expression = pickExcelCell(rowMap, ['expression', '단어', '숙어', '표현', 'expr', 'idiom', 'word']);
        if (!expression) continue;
        const lower = expression.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);

        const meaning = pickExcelCell(rowMap, ['meaning', '뜻', '의미', '한국어뜻', '해석']);
        const rawLevel = pickExcelCell(rowMap, ['level', '난이도', '레벨']).toLowerCase();
        const level =
          rawLevel.includes('기초') || rawLevel.includes('초급') || rawLevel.includes('begin')
            ? 'beginner'
            : 'intermediate';
        const contextTag =
          pickExcelCell(rowMap, ['contextTag', '태그', '상황', '출처태그', 'tag', 'category']) || '일상';
        const casualExample = pickExcelCell(rowMap, ['casual', '예문', '구어체예문', 'example']);
        const textbookExample = pickExcelCell(rowMap, ['textbook', '뉴스예문', '교재예문', '격식예문']);
        const konglish = pickExcelCell(rowMap, ['konglish', '콩글리시', '직역']);
        const sourceUrl = pickExcelCell(rowMap, ['sourceUrl', '출처', 'url', '링크', '유튜브']);

        const missingCore = !meaning || !casualExample;
        const baseObj = Evaluator.buildFallbackExpression({
          expression,
          meaning,
          level,
          contextTag,
          casualExample,
          textbookExample,
          konglish
        });

        // If meaning or casual was missing, keep them empty so UI clearly flags them for AI fill or manual edit
        if (!meaning) baseObj.meaning = '';
        if (!casualExample) baseObj.examples.casual = '';

        const dup = getExpressionDuplicateStatus(expression);
        parsedItems.push({
          ...baseObj,
          sourceUrl,
          sourceQuote: '',
          isTitleEstimated: false,
          _needsAiFill: missingCore,
          _fromExcel: true,
          _checked: dup !== 'base'
        });

        if (missingCore) needsAiCount++;
        else readyCount++;
      }

      if (!parsedItems.length) {
        throw new Error('유효한 "expression(또는 단어/숙어/표현)" 열을 찾지 못했습니다.');
      }

      batchDraftItems = parsedItems;
      batchLastParams = null;
      setAddExprMode('batch');
      setBatchStep(2);
      renderBatchDraftList();

      if (el.batchPreviewBanner) {
        el.batchPreviewBanner.classList.remove('is-error', 'is-fallback');
        el.batchPreviewBanner.classList.add('is-ai');
        el.batchPreviewBanner.textContent = `📊 "${file.name}"에서 ${parsedItems.length}개 표현을 불러왔어요 (즉시 저장 가능 ${readyCount}개 · 빈 칸 AI 채우기 필요 ${needsAiCount}개).`;
      }

      showToast(`📊 ${parsedItems.length}개 표현을 체크리스트로 불러왔어요!`);
    } catch (err) {
      const msg = err && err.message ? err.message : '파일을 읽는 중 오류가 발생했습니다.';
      if (el.excelParseStatus) {
        el.excelParseStatus.classList.remove('hidden');
        el.excelParseStatus.classList.add('is-error');
        el.excelParseStatus.textContent = `❌ ${msg}`;
      }
      showToast(`❌ ${msg}`, 4500);
    } finally {
      if (el.excelFileInput) el.excelFileInput.value = '';
    }
  }

  async function handleBatchAiFill() {
    if (!batchDraftItems.length) return;
    const saved = Storage.getState();
    if (el.batchAiFillBtn) {
      el.batchAiFillBtn.disabled = true;
      el.batchAiFillBtn.textContent = '✨ AI 채우기 준비 중...';
    }
    if (el.confirmBatchSaveBtn) el.confirmBatchSaveBtn.disabled = true;

    try {
      const res = await Evaluator.fillMissingExpressionsWithAi(
        batchDraftItems,
        saved.aiConfig,
        ({ currentChunk, totalChunks, filledCount, totalTargets }) => {
          if (el.batchAiFillBtn) {
            el.batchAiFillBtn.textContent = `✨ AI 채우는 중... (${currentChunk}/${totalChunks} 구간 · ${filledCount}/${totalTargets})`;
          }
        }
      );

      batchDraftItems = res.items;
      renderBatchDraftList();
      if (el.batchPreviewBanner) {
        el.batchPreviewBanner.classList.remove('is-error', 'is-fallback');
        el.batchPreviewBanner.classList.add('is-ai');
        const modelPart = res.model ? ` (${res.model})` : '';
        el.batchPreviewBanner.textContent = `✨ AI${modelPart}로 비어 있던 ${res.filledCount}개 표현을 모두 채웠어요! 확인 후 일괄 저장을 눌러 주세요.`;
      }
      showToast(`✨ ${res.filledCount}개 표현의 빈 칸을 AI로 채웠어요!`);
    } catch (err) {
      const msg = err && err.message ? err.message : 'AI 자동 채우기 중 오류가 발생했습니다.';
      showToast(`❌ ${msg}`, 5000);
    } finally {
      if (el.batchAiFillBtn) el.batchAiFillBtn.disabled = false;
      updateBatchSelectedCounter();
    }
  }

  async function handleConfirmBatchSave() {
    const selected = batchDraftItems.filter((item) => item._checked);
    if (!selected.length) {
      showToast('저장할 표현을 1개 이상 선택해 주세요.');
      return;
    }

    const createdBy = Storage.getActiveUser() || '익명';
    const shouldBookmark = Boolean(el.batchBookmarkCheck && el.batchBookmarkCheck.checked);
    const seenInBatch = new Set();
    const toSave = [];
    let skippedBase = 0;
    let overwriteCount = 0;

    for (const item of selected) {
      const expr = String(item.expression || '').trim();
      const meaning = String(item.meaning || '').trim();
      if (!expr || !meaning) {
        showToast('선택된 항목 중 표현 또는 뜻이 비어 있는 카드가 있어요. [✨ 빈 칸만 AI 자동 채우기]를 먼저 눌러 주세요.', 4500);
        return;
      }
      const lower = expr.toLowerCase();
      if (seenInBatch.has(lower)) continue;
      seenInBatch.add(lower);

      const dup = getExpressionDuplicateStatus(expr);
      if (dup === 'base') {
        skippedBase++;
        continue;
      }
      if (dup === 'custom') overwriteCount++;
      toSave.push(item);
    }

    if (!toSave.length) {
      showToast('선택된 표현이 모두 기본 60개 목록에 이미 있어요.');
      return;
    }

    if (el.confirmBatchSaveBtn) el.confirmBatchSaveBtn.disabled = true;
    if (el.batchRegenerateBtn) el.batchRegenerateBtn.disabled = true;
    if (el.batchBackBtn) el.batchBackBtn.disabled = true;

    try {
      const baseIndex = sharedExpressions.length;
      const exprObjs = toSave.map((item, i) => {
        const expression = String(item.expression || '').trim();
        const lower = expression.toLowerCase();
        const existingCustom = sharedExpressions.find(
          (s) => String(s.expression || '').trim().toLowerCase() === lower
        );
        const customId = existingCustom
          ? existingCustom.id
          : `custom-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`;
        const customNo = existingCustom
          ? existingCustom.no
          : `C${String(baseIndex + i + 1).padStart(2, '0')}`;

        const casual =
          String((item.examples && item.examples.casual) || '').trim() ||
          `I often use "${expression}" in real life.`;
        const textbook =
          String((item.examples && item.examples.textbook) || '').trim() || casual;
        const mergedKeywords = Array.from(
          new Set([
            lower,
            ...(Array.isArray(item.keywords) ? item.keywords : [])
          ])
        ).filter(Boolean);

        return {
          id: customId,
          no: customNo,
          level: item.level === 'beginner' ? 'beginner' : 'intermediate',
          expression,
          ipa: String(item.ipa || '').trim(),
          meaning: String(item.meaning || '').trim(),
          konglish: String(item.konglish || '').trim() || '-',
          contextTag: String(item.contextTag || '유튜브').trim() || '유튜브',
          contextDesc:
            String(item.contextDesc || '').trim() ||
            '실제 영상·콘텐츠에서 원어민이 자주 사용하는 표현이에요.',
          prompts:
            Array.isArray(item.prompts) && item.prompts.length >= 2
              ? item.prompts
              : [
                  `실제 대화에서 "${item.meaning}"라는 뜻으로 핵심 표현을 넣어 말해보세요.`,
                  `다른 상황에서도 "${item.meaning}"의 뉘앙스로 한 문장 만들어 보세요.`
                ],
          examples: {
            casual,
            textbook,
            casualAlt: (item.examples && item.examples.casualAlt) || textbook || casual
          },
          pronunciation: {
            hangul: (item.pronunciation && item.pronunciation.hangul) || expression,
            tip:
              (item.pronunciation && item.pronunciation.tip) ||
              '원어민 TTS와 YouGlish 링크로 강세와 연음을 따라 말해 보세요.',
            ...(item.pronunciation && Array.isArray(item.pronunciation.visual)
              ? { visual: item.pronunciation.visual }
              : {})
          },
          grammarNote:
            item.grammarNote ||
            `"${expression}"은(는) "${item.meaning}"의 뜻으로 원어민이 자주 사용하는 표현입니다.`,
          keywords: mergedKeywords,
          sourceUrl: String(item.sourceUrl || '').trim(),
          sourceQuote: String(item.sourceQuote || '').trim(),
          isTitleEstimated: Boolean(item.isTitleEstimated),
          isCustom: true,
          createdBy,
          _overwrite: Boolean(existingCustom)
        };
      });

      if (el.confirmBatchSaveBtn) {
        el.confirmBatchSaveBtn.textContent = `☁️ 0 / ${exprObjs.length}개 저장 중...`;
      }

      const batchRes = await Storage.addSharedExpressionsBatch(
        exprObjs,
        createdBy,
        ({ saved, total }) => {
          if (el.confirmBatchSaveBtn) {
            el.confirmBatchSaveBtn.textContent = `☁️ ${saved} / ${total}개 저장 중...`;
          }
        }
      );

      if (!batchRes || !batchRes.ok) {
        showToast(`DB 일괄 저장 실패: ${(batchRes && batchRes.error) || '알 수 없는 오류'}`, 4500);
        return;
      }

      sharedExpressions = batchRes.expressions || Storage.getCachedSharedExpressions();

      if (shouldBookmark) {
        exprObjs.forEach((eo) => {
          const savedItem = sharedExpressions.find(
            (s) => String(s.expression || '').toLowerCase() === eo.expression.toLowerCase()
          );
          if (savedItem && savedItem.id) {
            Storage.toggleBookmark(savedItem.id, true);
          }
        });
      }

      updateHeaderStats();
      updateSyncTimeLabel();
      if (el.bookmarksModal && el.bookmarksModal.classList.contains('open')) {
        openBookmarksModal();
      }
      batchDraftItems = [];
      batchLastParams = null;
      closeAddExprModal();

      const totalCount = getAllExpressions().length;
      const savedCount = batchRes.count || exprObjs.length;
      const skipPart = skippedBase > 0 ? ` · 기본 중복 ${skippedBase}개 건너뜀` : '';
      const overwritePart = overwriteCount > 0 ? ` · 기존 ${overwriteCount}개 덮어쓰기` : '';
      const bookmarkPart = shouldBookmark ? ' · 복습노트 추가됨' : '';
      if (!batchRes.synced) {
        showToast(
          `💾 ${savedCount}개 표현 로컬 저장 완료 (오프라인${skipPart}${overwritePart}${bookmarkPart} · 총 ${totalCount}개)`,
          4500
        );
      } else {
        showToast(
          `✅ ${savedCount}개 표현을 공용 DB에 일괄 저장했어요! (총 ${totalCount}개${skipPart}${overwritePart}${bookmarkPart})`,
          4500
        );
      }
    } finally {
      if (el.batchRegenerateBtn) el.batchRegenerateBtn.disabled = false;
      if (el.batchBackBtn) el.batchBackBtn.disabled = false;
      updateBatchSelectedCounter();
    }
  }

  async function syncSharedExpressions() {
    if (!Storage || !Storage.fetchSharedExpressions) return null;
    const prevCount = getAllExpressions().length;
    const res = await Storage.fetchSharedExpressions();
    if (res && Array.isArray(res.expressions)) {
      sharedExpressions = res.expressions;
      const nextCount = getAllExpressions().length;
      if (nextCount !== prevCount) {
        updateHeaderStats();
      }
    }
    return res;
  }

  async function syncSharedMovieLines() {
    if (!Storage || !Storage.fetchSharedMovieLines) return null;
    const res = await Storage.fetchSharedMovieLines();
    const lines =
      res && Array.isArray(res.lines) && res.lines.length
        ? res.lines
        : Storage.getCachedSharedMovieLines
        ? Storage.getCachedSharedMovieLines()
        : [];

    if (
      lines.length &&
      window.ShadowingStudio &&
      typeof window.ShadowingStudio.setLines === 'function'
    ) {
      window.ShadowingStudio.setLines(lines);
    }
    return res;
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
      const [res, sharedRes] = await Promise.all([
        Storage.syncWithRemote({ forcePush: manual }),
        syncSharedExpressions(),
        syncSharedMovieLines()
      ]);

      updateHeaderStats();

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
        if (window.ShadowingStudio && typeof window.ShadowingStudio.renderAll === 'function') {
          window.ShadowingStudio.renderAll();
        }
        if (manual) showToast('Google 시트에서 최신 기록과 공용 표현을 불러왔어요!');
      } else if (manual) {
        const sharedCount =
          sharedRes && Array.isArray(sharedRes.expressions)
            ? sharedRes.expressions.length
            : sharedExpressions.length;
        showToast(
          sharedCount > 0
            ? `Google 시트 동기화 완료! (공용 표현 ${sharedCount}개 포함 총 ${getAllExpressions().length}개)`
            : 'Google 시트에 학습 기록을 동기화했어요!'
        );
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

    if (el.openAddExprBtn) {
      el.openAddExprBtn.addEventListener('click', openAddExprModal);
    }
    if (el.closeAddExprBtn) {
      el.closeAddExprBtn.addEventListener('click', closeAddExprModal);
    }
    if (el.cancelAddExprBtn) {
      el.cancelAddExprBtn.addEventListener('click', closeAddExprModal);
    }
    if (el.addExprModal) {
      el.addExprModal.addEventListener('click', (e) => {
        if (e.target === el.addExprModal) closeAddExprModal();
      });
    }
    if (el.tagPresetChips) {
      el.tagPresetChips.forEach((chip) => {
        chip.addEventListener('click', () => {
          if (el.addExprTag) el.addExprTag.value = chip.dataset.tagPreset || '일상';
          updateTagPresetActive(chip.dataset.tagPreset);
        });
      });
    }
    if (el.addExprTag) {
      el.addExprTag.addEventListener('input', (e) => {
        updateTagPresetActive(e.target.value);
      });
    }
    if (el.addExprForm) {
      el.addExprForm.addEventListener('submit', handleGenerateDraftSubmit);
    }
    if (el.openFallbackDraftBtn) {
      el.openFallbackDraftBtn.addEventListener('click', () => {
        if (!pendingDraftInput) return;
        runDraftGeneration(pendingDraftInput, { forceFallback: true, fromStep2: false });
      });
    }
    if (el.backToStep1Btn) {
      el.backToStep1Btn.addEventListener('click', () => {
        hideAddExprApiError();
        renderAddExprStep1Banner();
        setAddExprStep(1);
      });
    }
    if (el.regenerateDraftBtn) {
      el.regenerateDraftBtn.addEventListener('click', handleRegenerateDraft);
    }
    if (el.confirmSaveDraftBtn) {
      el.confirmSaveDraftBtn.addEventListener('click', handleConfirmSaveDraft);
    }
    if (el.addModeSingleBtn) {
      el.addModeSingleBtn.addEventListener('click', () => setAddExprMode('single'));
    }
    if (el.addModeBatchBtn) {
      el.addModeBatchBtn.addEventListener('click', () => setAddExprMode('batch'));
    }
    if (el.addModeExcelBtn) {
      el.addModeExcelBtn.addEventListener('click', () => setAddExprMode('excel'));
    }
    if (el.cancelBatchBtn) {
      el.cancelBatchBtn.addEventListener('click', closeAddExprModal);
    }
    if (el.cancelExcelBtn) {
      el.cancelExcelBtn.addEventListener('click', closeAddExprModal);
    }
    if (el.downloadCsvTemplateBtn) {
      el.downloadCsvTemplateBtn.addEventListener('click', downloadExcelCsvTemplate);
    }
    if (el.selectExcelFileBtn && el.excelFileInput) {
      el.selectExcelFileBtn.addEventListener('click', () => el.excelFileInput.click());
    }
    if (el.excelFileInput) {
      el.excelFileInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) parseExcelOrCsvFile(file);
      });
    }
    if (el.excelDropzone) {
      el.excelDropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        el.excelDropzone.classList.add('is-dragover');
      });
      el.excelDropzone.addEventListener('dragleave', () => {
        el.excelDropzone.classList.remove('is-dragover');
      });
      el.excelDropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        el.excelDropzone.classList.remove('is-dragover');
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) parseExcelOrCsvFile(file);
      });
    }
    if (el.batchAiFillBtn) {
      el.batchAiFillBtn.addEventListener('click', handleBatchAiFill);
    }
    if (el.batchSourceUrl) {
      el.batchSourceUrl.addEventListener('input', (e) => {
        const val = String(e.target.value || '').trim().toLowerCase();
        if (!el.batchDefaultTag) return;
        const cur = el.batchDefaultTag.value.trim();
        if (cur === '유튜브' || cur === '뉴스/CNN' || cur === '웹 아티클' || !cur) {
          if (val.includes('youtube.com') || val.includes('youtu.be')) {
            el.batchDefaultTag.value = '유튜브';
          } else if (val.includes('cnn.com') || val.includes('bbc.') || val.includes('reuters.') || val.includes('nytimes.')) {
            el.batchDefaultTag.value = '뉴스/CNN';
          } else if (/^https?:\/\//.test(val)) {
            el.batchDefaultTag.value = '웹 아티클';
          }
        }
      });
    }
    if (el.batchExtractForm) {
      el.batchExtractForm.addEventListener('submit', handleBatchExtractSubmit);
    }
    if (el.retryBatchExtractBtn) {
      el.retryBatchExtractBtn.addEventListener('click', () => {
        if (batchRetryParams) {
          runBatchExtraction(batchRetryParams, { fromStep2: false });
          return;
        }
        const url = String(el.batchSourceUrl ? el.batchSourceUrl.value : '').trim();
        const transcript = String(el.batchTranscriptInput ? el.batchTranscriptInput.value : '').trim();
        const rawCount = el.batchExtractCount ? el.batchExtractCount.value : 'all';
        const count = rawCount === 'all' ? 'all' : Number(rawCount) || 10;
        const defaultTag = String(el.batchDefaultTag ? el.batchDefaultTag.value : '').trim() || '유튜브';
        runBatchExtraction({ url, transcript, count, defaultTag, sourceTitle: '' }, { fromStep2: false });
      });
    }
    if (el.runTitleEstimateBtn) {
      el.runTitleEstimateBtn.addEventListener('click', () => {
        if (!pendingTitleFallbackMeta) return;
        const rawCount = el.batchExtractCount ? el.batchExtractCount.value : 'all';
        const meta = {
          ...pendingTitleFallbackMeta,
          count: rawCount === 'all' ? 10 : Number(rawCount) || 10,
          defaultTag: String(el.batchDefaultTag ? el.batchDefaultTag.value : '').trim() || '유튜브'
        };
        runBatchTitleEstimation(meta, { fromStep2: false });
      });
    }
    if (el.focusTranscriptBtn) {
      el.focusTranscriptBtn.addEventListener('click', () => {
        if (el.batchTranscriptInput) {
          el.batchTranscriptInput.focus();
          el.batchTranscriptInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
    }
    if (el.batchSelectAllCheck) {
      el.batchSelectAllCheck.addEventListener('change', (e) => {
        const checked = e.target.checked;
        batchDraftItems.forEach((item) => {
          item._checked = checked;
        });
        renderBatchDraftList();
      });
    }
    if (el.batchBackBtn) {
      el.batchBackBtn.addEventListener('click', () => {
        hideBatchError();
        renderBatchStep1Banner();
        setBatchStep(1);
      });
    }
    if (el.batchRegenerateBtn) {
      el.batchRegenerateBtn.addEventListener('click', () => {
        if (!batchLastParams) return;
        runBatchExtraction(batchLastParams, { fromStep2: true });
      });
    }
    if (el.confirmBatchSaveBtn) {
      el.confirmBatchSaveBtn.addEventListener('click', handleConfirmBatchSave);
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

    el.aiApiKeyInput.addEventListener('input', hideSettingsKeyError);
    el.aiProviderSelect.addEventListener('change', hideSettingsKeyError);

    el.saveSettingsBtn.addEventListener('click', async () => {
      const provider = el.aiProviderSelect.value;
      const apiKey =
        Evaluator && Evaluator.cleanApiKey
          ? Evaluator.cleanApiKey(el.aiApiKeyInput.value)
          : String(el.aiApiKeyInput.value || '')
              .replace(/[\r\n]+/g, '')
              .trim();
      const validation =
        Evaluator && Evaluator.validateAiConfig
          ? Evaluator.validateAiConfig({ provider, apiKey })
          : { valid: true, provider, apiKey };

      if (!validation.valid) {
        showSettingsKeyError(validation.message);
        showToast(`⚠️ ${validation.message}`, 4000);
        el.aiApiKeyInput.focus();
        return;
      }

      hideSettingsKeyError();
      Storage.saveAiConfig(provider, apiKey);
      if (el.ttsProviderSelect && typeof Storage.saveTtsConfig === 'function') {
        const ttsProvider = el.ttsProviderSelect.value || 'browser';
        const ttsVoicePreset =
          (el.ttsVoicePresetSelect && el.ttsVoicePresetSelect.value) || 'browser-auto';
        const ttsApiKey = el.ttsApiKeyInput ? el.ttsApiKeyInput.value : '';
        const elevenLabsVoiceId = el.ttsElevenVoiceIdInput
          ? el.ttsElevenVoiceIdInput.value
          : '';
        Storage.saveTtsConfig({
          provider: ttsProvider,
          voicePreset: ttsVoicePreset,
          apiKey: ttsApiKey,
          elevenLabsVoiceId
        });
        populateShadowVoiceSelect(ttsVoicePreset);
      }
      if (el.gsWebAppUrlInput) {
        Storage.setWebAppUrl(el.gsWebAppUrlInput.value);
      }

      const shouldVerifyGemini =
        Boolean(apiKey) &&
        validation.provider === 'gemini' &&
        Evaluator &&
        typeof Evaluator.resolveGeminiModel === 'function';

      if (shouldVerifyGemini) {
        el.saveSettingsBtn.disabled = true;
        el.saveSettingsBtn.textContent = '🔍 Gemini 모델 확인 중...';
        try {
          const resolved = await Evaluator.resolveGeminiModel(apiKey, { forceRefresh: true });
          el.settingsModal.classList.remove('open');
          showToast(`✅ Gemini 연결 완료 (자동 선택 모델: ${resolved.shortName})`, 4200);
        } catch (err) {
          const msg = err && err.message ? err.message : 'Gemini 모델 목록 조회에 실패했습니다.';
          showSettingsKeyError(`설정은 저장되었으나 연결 확인에 실패했습니다: ${msg}`);
          showToast(`❌ ${msg}`, 5500);
        } finally {
          el.saveSettingsBtn.disabled = false;
          el.saveSettingsBtn.textContent = '설정 저장';
        }
        return;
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
    populateShadowVoiceSelect();

    if (el.ttsProviderSelect) {
      el.ttsProviderSelect.addEventListener('change', (e) => {
        populateSettingsTtsPresets(e.target.value || 'browser');
      });
    }
    if (el.ttsVoicePresetSelect) {
      el.ttsVoicePresetSelect.addEventListener('change', updateTtsSettingsVisibility);
    }
    if (el.shadowVoicePresetSelect) {
      el.shadowVoicePresetSelect.addEventListener('change', (e) => {
        const presetId = e.target.value || 'browser-auto';
        const preset =
          TTS && typeof TTS.findPresetById === 'function'
            ? TTS.findPresetById(presetId)
            : { provider: 'browser', label: presetId };
        const savedCfg = Storage.saveTtsConfig({
          provider: preset.provider,
          voicePreset: presetId
        });
        const hasKey = Boolean(
          savedCfg.apiKey ||
            (preset.provider === 'openai' &&
              Storage.loadState().aiConfig &&
              Storage.loadState().aiConfig.provider === 'openai' &&
              Storage.loadState().aiConfig.apiKey)
        );
        if (preset.provider !== 'browser' && !hasKey) {
          showToast(`🎙️ ${preset.label} 선택됨 (API 키 미설정 시 브라우저 음성으로 자동 폴백)`, 3600);
        } else {
          showToast(`🎙️ 음성 화자 변경: ${preset.label}`);
        }
      });
    }

    function setAppMode(mode) {
      const isShadowing = mode === 'shadowing';
      if (TTS && typeof TTS.stop === 'function') TTS.stop();
      resetReadAloudUI();
      if (window.ShadowingStudio && typeof window.ShadowingStudio.stopAllAudio === 'function') {
        window.ShadowingStudio.stopAllAudio();
      }

      if (el.appModeBtns) {
        el.appModeBtns.forEach((btn) => {
          const active = btn.dataset.appMode === mode;
          btn.classList.toggle('active', active);
          btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
      }

      if (el.heroCard) el.heroCard.classList.toggle('hidden', isShadowing);
      if (el.shadowingSection) el.shadowingSection.classList.toggle('hidden', !isShadowing);

      if (isShadowing) {
        if (el.quizSection) el.quizSection.classList.add('hidden');
        if (el.feedbackSection) el.feedbackSection.classList.add('hidden');
        if (window.ShadowingStudio && typeof window.ShadowingStudio.renderAll === 'function') {
          window.ShadowingStudio.renderAll();
        }
        syncSharedMovieLines();
      } else {
        if (el.quizSection) el.quizSection.classList.toggle('hidden', state.view !== 'quiz');
        if (el.feedbackSection) el.feedbackSection.classList.toggle('hidden', state.view !== 'feedback');
      }
    }

    if (el.appModeBtns) {
      el.appModeBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          setAppMode(btn.dataset.appMode || 'writing');
        });
      });
    }

    if (window.ShadowingStudio && typeof window.ShadowingStudio.init === 'function') {
      window.ShadowingStudio.init({
        getAllExpressions,
        showToast,
        onProgressChange: updateHeaderStats,
        onUploadMovieLines: async (uploadedLines) => {
          const items = Array.isArray(uploadedLines) ? uploadedLines : [];
          if (!Storage || !Storage.saveSharedMovieLinesBatch) {
            showToast(`🎬 ${items.length}개의 영화 대사 클립을 로컬에 불러왔어요!`);
            return;
          }
          showToast(`☁️ 시트 DB에 ${items.length}개 대사를 저장하는 중...`);
          const res = await Storage.saveSharedMovieLinesBatch(items);
          if (res && res.ok && res.synced) {
            if (Array.isArray(res.lines) && res.lines.length && window.ShadowingStudio.setLines) {
              window.ShadowingStudio.setLines(res.lines);
            }
            showToast(`시트 DB에 ${res.count || items.length}개 대사 저장 완료`);
          } else if (res && res.ok) {
            showToast(`로컬에 ${res.count || items.length}개 대사 저장됨 (시트 미연동/오프라인)`);
          } else {
            showToast((res && res.error) || '대사 DB 저장에 실패했어요.');
          }
        }
      });
    }

    // Generate an initial set immediately from localStorage, then sync latest from Google Sheet
    startNewQuiz({ keepSame: false, scroll: false });
    runSheetSync({ manual: false });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
