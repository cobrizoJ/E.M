/**
 * Bookmark Review Modes:
 * - List view (existing bookmarks + weak badge)
 * - Fill-in-the-Blank (빈칸넣기) with hints & flexible contraction grading
 * - Dictation (받아쓰기) with TTS 0.75x/1.0x playback & word-level LCS diff highlight
 */
(function () {
  const CONTRACTION_MAP = {
    "i'm": 'i am',
    im: 'i am',
    "you're": 'you are',
    youre: 'you are',
    "we're": 'we are',
    "they're": 'they are',
    theyre: 'they are',
    "it's": 'it is',
    "that's": 'that is',
    thats: 'that is',
    "what's": 'what is',
    whats: 'what is',
    "who's": 'who is',
    whos: 'who is',
    "where's": 'where is',
    wheres: 'where is',
    "there's": 'there is',
    theres: 'there is',
    "let's": 'let us',
    lets: 'let us',
    "don't": 'do not',
    dont: 'do not',
    "doesn't": 'does not',
    doesnt: 'does not',
    "didn't": 'did not',
    didnt: 'did not',
    "can't": 'cannot',
    cant: 'cannot',
    "won't": 'will not',
    wont: 'will not',
    "isn't": 'is not',
    isnt: 'is not',
    "aren't": 'are not',
    arent: 'are not',
    "wasn't": 'was not',
    wasnt: 'was not',
    "weren't": 'were not',
    werent: 'were not',
    "haven't": 'have not',
    havent: 'have not',
    "hasn't": 'has not',
    hasnt: 'has not',
    "wouldn't": 'would not',
    wouldnt: 'would not',
    "couldn't": 'could not',
    couldnt: 'could not',
    "shouldn't": 'should not',
    shouldnt: 'should not',
    "i've": 'i have',
    ive: 'i have',
    "i'll": 'i will',
    "you'll": 'you will',
    "we'll": 'we will',
    "i'd": 'i would',
    "you'd": 'you would',
    gonna: 'going to',
    wanna: 'want to',
    gotta: 'got to',
    kinda: 'kind of',
    sorta: 'sort of',
    lemme: 'let me',
    gimme: 'give me',
    dunno: 'do not know',
    outta: 'out of',
    lotta: 'lot of'
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escapeRegex(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function normalizeText(str, expandContractions = true) {
    let s = String(str || '')
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[.,!?;:"()[\]]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (expandContractions) {
      s = s
        .split(' ')
        .map((w) => CONTRACTION_MAP[w] || w)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
    }
    return s;
  }

  function normalizeWordToken(word) {
    const cleaned = String(word || '')
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .replace(/^[^a-z0-9']+|[^a-z0-9']+$/gi, '');
    return cleaned;
  }

  function areWordsEquivalent(a, b) {
    const na = normalizeWordToken(a);
    const nb = normalizeWordToken(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    if (na.replace(/'/g, '') === nb.replace(/'/g, '')) return true;
    const ea = CONTRACTION_MAP[na] || na;
    const eb = CONTRACTION_MAP[nb] || nb;
    return ea === eb;
  }

  /**
   * Build a fill-in-the-blank prompt from an expression item.
   */
  function buildBlankQuestion(item) {
    const sentence =
      (item.examples && item.examples.casual) ||
      (item.examples && item.examples.casualAlt) ||
      item.expression;

    const candidates = Array.from(
      new Set([item.expression, ...(Array.isArray(item.keywords) ? item.keywords : [])].filter(Boolean))
    ).sort((a, b) => b.length - a.length);

    for (const cand of candidates) {
      const normalizedCand = cand.replace(/[’‘]/g, "'");
      const normalizedSentence = sentence.replace(/[’‘]/g, "'");
      const regex = new RegExp(`(^|[^a-zA-Z0-9'])(${escapeRegex(normalizedCand)})(?=$|[^a-zA-Z0-9'])`, 'i');
      const match = regex.exec(normalizedSentence);
      if (match) {
        const startIdx = match.index + match[1].length;
        const endIdx = startIdx + match[2].length;
        const target = sentence.slice(startIdx, endIdx);
        return {
          hasSentenceBlank: true,
          before: sentence.slice(0, startIdx),
          target,
          after: sentence.slice(endIdx),
          sentence,
          accepted: candidates.concat([target])
        };
      }
    }

    return {
      hasSentenceBlank: false,
      before: '',
      target: item.expression,
      after: '',
      sentence,
      accepted: candidates
    };
  }

  function formatLengthHint(target) {
    const words = String(target || '').trim().split(/\s+/).filter(Boolean);
    const counts = words.map((w) => w.replace(/[^a-zA-Z0-9]/g, '').length).filter((n) => n > 0);
    return `${words.length}단어 (${counts.join(' + ')}글자)`;
  }

  function formatFirstLetterHint(target) {
    return String(target || '')
      .trim()
      .split(/\s+/)
      .map((w) => {
        if (w.length <= 1) return w;
        return w[0] + '_'.repeat(Math.max(1, w.length - 1));
      })
      .join(' ');
  }

  function evaluateBlankAnswer(userInput, blankInfo) {
    const raw = String(userInput || '').trim();
    if (!raw) {
      return { isCorrect: false, userInput: raw, expected: blankInfo.target };
    }

    const normUserExpanded = normalizeText(raw, true);
    const normUserNoApos = normalizeText(raw, false).replace(/'/g, '');

    const isCorrect = blankInfo.accepted.some((ans) => {
      const normAnsExpanded = normalizeText(ans, true);
      const normAnsNoApos = normalizeText(ans, false).replace(/'/g, '');
      return (
        normUserExpanded === normAnsExpanded ||
        normUserNoApos === normAnsNoApos
      );
    });

    return {
      isCorrect,
      userInput: raw,
      expected: blankInfo.target
    };
  }

  /**
   * Word-level LCS diff between target sentence and user dictation input.
   */
  function evaluateDictation(userInput, targetSentence) {
    const targetWords = String(targetSentence || '').trim().split(/\s+/).filter(Boolean);
    const userWords = String(userInput || '').trim().split(/\s+/).filter(Boolean);

    const n = targetWords.length;
    const m = userWords.length;
    const dp = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));

    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (areWordsEquivalent(targetWords[i], userWords[j])) {
          dp[i][j] = 1 + dp[i + 1][j + 1];
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
    }

    const targetDiff = [];
    const userDiff = [];
    let i = 0;
    let j = 0;
    let matchedCount = 0;

    while (i < n && j < m) {
      if (areWordsEquivalent(targetWords[i], userWords[j])) {
        targetDiff.push({ text: targetWords[i], status: 'matched' });
        userDiff.push({ text: userWords[j], status: 'matched' });
        matchedCount++;
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        targetDiff.push({ text: targetWords[i], status: 'missed' });
        i++;
      } else {
        userDiff.push({ text: userWords[j], status: 'wrong' });
        j++;
      }
    }
    while (i < n) {
      targetDiff.push({ text: targetWords[i], status: 'missed' });
      i++;
    }
    while (j < m) {
      userDiff.push({ text: userWords[j], status: 'wrong' });
      j++;
    }

    // Also check full contraction-normalized equality (e.g., "going to" vs "gonna")
    const fullExact = normalizeText(userInput, true) === normalizeText(targetSentence, true);
    const accuracy = fullExact
      ? 100
      : n > 0
      ? Math.round((matchedCount / n) * 100)
      : 0;

    const isPerfect = fullExact || (matchedCount === n && userDiff.every((d) => d.status === 'matched'));

    return {
      isPerfect,
      accuracy,
      matchedCount,
      totalWords: n,
      targetDiff,
      userDiff,
      userInput: String(userInput || '').trim(),
      targetSentence
    };
  }

  function createController({ Storage, TTS, getExpressions, getVoiceURI, onStatsChange, showToast, onCloseModal }) {
    let currentMode = 'list'; // 'list' | 'blank' | 'dictation'
    let activePoolIds = null; // null = all bookmarked, array = retry subset
    let lastResults = null;
    let dictationRates = {}; // id -> 0.75 | 1.0

    function getBookmarkedItems() {
      const saved = Storage.loadState();
      const all = getExpressions().filter((e) => saved.bookmarks.includes(e.id));
      if (Array.isArray(activePoolIds) && activePoolIds.length) {
        const set = new Set(activePoolIds);
        const filtered = all.filter((e) => set.has(e.id));
        if (filtered.length) return filtered;
      }
      return all;
    }

    function renderModeTabs(container, totalBookmarked) {
      return `
        <div class="review-mode-bar" role="tablist" aria-label="복습 모드 선택">
          <button type="button" class="review-mode-btn ${currentMode === 'list' ? 'active' : ''}" data-review-mode="list">
            📋 목록 (${totalBookmarked})
          </button>
          <button type="button" class="review-mode-btn ${currentMode === 'blank' ? 'active' : ''}" data-review-mode="blank">
            🧩 빈칸넣기
          </button>
          <button type="button" class="review-mode-btn ${currentMode === 'dictation' ? 'active' : ''}" data-review-mode="dictation">
            🎧 받아쓰기
          </button>
        </div>
      `;
    }

    function wireModeTabs(container) {
      container.querySelectorAll('[data-review-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          TTS.stop();
          const nextMode = btn.dataset.reviewMode;
          if (nextMode !== currentMode) {
            currentMode = nextMode;
            activePoolIds = null;
            lastResults = null;
            render(container);
          }
        });
      });
    }

    function buildExternalLinksHtml(expression, sourceUrl = '') {
      const expr = String(expression || '').trim();
      const vloglishUrl = `https://vloglish.homes/?q=${encodeURIComponent(expr)}`;
      const youglishUrl = `https://youglish.com/pronounce/${encodeURIComponent(expr)}/english`;
      const youtubeUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(
        `"${expr}" english`
      )}`;
      const newsUrl = `https://news.google.com/search?q=${encodeURIComponent(
        `"${expr}"`
      )}&hl=en-US&gl=US&ceid=US:en`;
      const safeSource = /^https?:\/\/.+/i.test(String(sourceUrl || '').trim())
        ? String(sourceUrl).trim()
        : '';

      return `
        <div class="bookmark-ext-links">
          <a class="ext-link" href="${vloglishUrl}" target="_blank" rel="noopener noreferrer">🎬 Vloglish ↗</a>
          <a class="ext-link" href="${youglishUrl}" target="_blank" rel="noopener noreferrer">🎧 YouGlish ↗</a>
          <a class="ext-link" href="${youtubeUrl}" target="_blank" rel="noopener noreferrer">▶️ YouTube 실제 사용 ↗</a>
          <a class="ext-link" href="${newsUrl}" target="_blank" rel="noopener noreferrer">📰 CNN/뉴스 문맥 ↗</a>
          ${
            safeSource
              ? `<a class="ext-link" href="${escapeHtml(safeSource)}" target="_blank" rel="noopener noreferrer">🔗 출처 원문 ↗</a>`
              : ''
          }
        </div>
      `;
    }

    function renderListView(container, items, weakSet) {
      const listHtml = items
        .map((item) => {
          const exampleText = (item.examples && item.examples.casual) || '';
          const speakText = exampleText ? `${item.expression}. ${exampleText}` : item.expression;
          const isWeak = weakSet.has(item.id);
          return `
            <div class="bookmark-item">
              <div class="bookmark-item-main">
                <div style="font-weight:800;font-size:15px;">
                  ${escapeHtml(item.expression)}
                  <span style="color:var(--coral);font-size:13px;font-weight:700;">${escapeHtml(item.meaning)}</span>
                  ${item.isCustom ? `<span class="custom-expr-badge" title="등록자: ${escapeHtml(item.createdBy || '익명')}">🌐 공용</span>` : ''}
                  ${isWeak ? '<span class="weak-badge">🔥 집중 복습</span>' : ''}
                </div>
                <div style="font-size:13px;color:var(--charcoal-light);margin-top:4px;">"${escapeHtml(exampleText)}"</div>
                ${
                  item.sourceQuote
                    ? `<div style="font-size:12px;color:var(--muted);margin-top:3px;">💬 출처 발화: “${escapeHtml(item.sourceQuote)}”</div>`
                    : ''
                }
                <div style="font-size:12px;color:var(--muted);margin-top:2px;">피해야 할 콩글리시: ${escapeHtml(item.konglish)} ❌</div>
                <div class="bookmark-tts-row">
                  <button type="button" class="tts-btn" data-bm-tts="${escapeHtml(speakText)}" data-rate="0.75">🐢 0.75x</button>
                  <button type="button" class="tts-btn" data-bm-tts="${escapeHtml(speakText)}" data-rate="1.0">🔊 1.0x</button>
                </div>
                ${buildExternalLinksHtml(item.expression, item.sourceUrl)}
              </div>
              <button type="button" class="bookmark-btn active" data-modal-unbookmark="${item.id}">해제</button>
            </div>
          `;
        })
        .join('');

      container.innerHTML = renderModeTabs(container, items.length) + listHtml;
      wireModeTabs(container);

      container.querySelectorAll('[data-bm-tts]').forEach((btn) => {
        btn.addEventListener('click', () => {
          TTS.speak(btn.dataset.bmTts, parseFloat(btn.dataset.rate), btn, getVoiceURI());
        });
      });

      container.querySelectorAll('[data-modal-unbookmark]').forEach((btn) => {
        btn.addEventListener('click', () => {
          TTS.stop();
          Storage.toggleBookmark(btn.dataset.modalUnbookmark, false);
          if (onStatsChange) onStatsChange();
          render(container);
        });
      });
    }

    function renderBlankView(container, items, totalBookmarked, weakSet) {
      const questions = items.map((item) => ({
        item,
        blank: buildBlankQuestion(item)
      }));

      const cardsHtml = questions
        .map(({ item, blank }, idx) => {
          const isWeak = weakSet.has(item.id);
          const sentenceHtml = blank.hasSentenceBlank
            ? `${escapeHtml(blank.before)}<span class="review-blank-slot">[ _____ ]</span>${escapeHtml(blank.after)}`
            : `<span class="review-blank-slot">[ _____ ]</span> <span style="font-size:12px;color:var(--muted);">(예문: ${escapeHtml(blank.sentence)})</span>`;

          return `
            <div class="review-card" data-review-card="${item.id}">
              <div class="review-card-head">
                <span class="review-q-num">Q${idx + 1} · ${item.level === 'beginner' ? '기초' : '중급'}</span>
                ${isWeak ? '<span class="weak-badge">🔥 집중 복습</span>' : ''}
              </div>
              <div class="review-meaning">뜻: <strong>${escapeHtml(item.meaning)}</strong></div>
              <div class="review-context">${escapeHtml(item.contextDesc || item.contextTag || '')}</div>
              <div class="review-sentence-box">${sentenceHtml}</div>
              <div class="review-hint-row">
                <button type="button" class="hint-chip-btn" data-hint-len="${item.id}">💡 글자 수 힌트</button>
                <button type="button" class="hint-chip-btn" data-hint-first="${item.id}">🔤 첫 글자 힌트</button>
                <span class="review-hint-text" id="blankHint_${item.id}"></span>
              </div>
              <input
                type="text"
                class="review-input"
                data-blank-input="${item.id}"
                placeholder="빈칸에 들어갈 영어 표현을 입력하세요"
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
              />
              <div class="review-item-feedback hidden" id="blankFb_${item.id}"></div>
            </div>
          `;
        })
        .join('');

      container.innerHTML = `
        ${renderModeTabs(container, totalBookmarked)}
        <div class="review-session-info">
          <span>${activePoolIds ? `🔥 틀린 문항 집중 재도전 (${items.length}개)` : `전체 북마크 ${items.length}문항 빈칸넣기`}</span>
          ${activePoolIds ? '<button type="button" class="hint-chip-btn" id="resetPoolBtn">전체 문항 보기</button>' : ''}
        </div>
        <div id="reviewSummarySlot"></div>
        <div class="review-list">${cardsHtml}</div>
        <div class="review-submit-bar">
          <button type="button" class="btn-primary" id="submitBlankReviewBtn">✅ 빈칸 채점하기</button>
        </div>
      `;

      wireModeTabs(container);

      const resetBtn = container.querySelector('#resetPoolBtn');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          activePoolIds = null;
          lastResults = null;
          render(container);
        });
      }

      questions.forEach(({ item, blank }) => {
        const hintEl = container.querySelector(`#blankHint_${item.id}`);
        container.querySelector(`[data-hint-len="${item.id}"]`)?.addEventListener('click', () => {
          hintEl.textContent = formatLengthHint(blank.target);
        });
        container.querySelector(`[data-hint-first="${item.id}"]`)?.addEventListener('click', () => {
          hintEl.textContent = formatFirstLetterHint(blank.target);
        });
      });

      container.querySelector('#submitBlankReviewBtn').addEventListener('click', () => {
        const results = questions.map(({ item, blank }) => {
          const inputEl = container.querySelector(`[data-blank-input="${item.id}"]`);
          const evalRes = evaluateBlankAnswer(inputEl ? inputEl.value : '', blank);
          return { item, blank, ...evalRes };
        });

        const wrongIds = results.filter((r) => !r.isCorrect).map((r) => r.item.id);
        const correctCount = results.length - wrongIds.length;
        const scoreAvg = results.length ? Math.round((correctCount / results.length) * 100) : 0;

        results.forEach((r) => {
          const fbEl = container.querySelector(`#blankFb_${r.item.id}`);
          const tip = (r.item.pronunciation && r.item.pronunciation.tip) || r.item.grammarNote || '';
          fbEl.classList.remove('hidden', 'ok', 'err');
          fbEl.classList.add(r.isCorrect ? 'ok' : 'err');
          fbEl.innerHTML = r.isCorrect
            ? `<div class="fb-status">✅ 정답! <span class="fb-expected">${escapeHtml(r.expected)}</span></div>
               <div class="fb-full-sentence">${escapeHtml(r.blank.sentence)}</div>`
            : `<div class="fb-status">❌ 다시 확인해 보세요</div>
               <div class="fb-compare">
                 <div><span class="fb-label">내 입력:</span> <span class="fb-wrong-val">${escapeHtml(r.userInput || '(미입력)')}</span></div>
                 <div><span class="fb-label">정답:</span> <span class="fb-expected">${escapeHtml(r.expected)}</span></div>
               </div>
               <div class="fb-full-sentence">${escapeHtml(r.blank.sentence)}</div>
               ${tip ? `<div class="fb-tip">💡 ${escapeHtml(tip)}</div>` : ''}`;
        });

        renderSummaryBanner(container, {
          mode: 'blank',
          total: results.length,
          correct: correctCount,
          scoreAvg,
          wrongIds
        });

        Storage.recordReviewSession({
          mode: 'blank',
          reviewedIds: results.map((r) => r.item.id),
          wrongIds,
          scoreAvg
        });
        if (onStatsChange) onStatsChange();
      });
    }

    function renderDictationView(container, items, totalBookmarked, weakSet) {
      const cardsHtml = items
        .map((item, idx) => {
          const targetSentence = (item.examples && item.examples.casual) || item.expression;
          const isWeak = weakSet.has(item.id);
          return `
            <div class="review-card" data-review-card="${item.id}">
              <div class="review-card-head">
                <span class="review-q-num">Q${idx + 1} · 받아쓰기</span>
                ${isWeak ? '<span class="weak-badge">🔥 집중 복습</span>' : ''}
              </div>
              <div class="dictation-audio-bar">
                <button type="button" class="tts-btn" data-dict-play="${item.id}" data-rate="0.75">🐢 0.75x 느리게</button>
                <button type="button" class="tts-btn" data-dict-play="${item.id}" data-rate="1.0">🔊 1.0x 원어민</button>
                <button type="button" class="tts-btn" data-dict-replay="${item.id}">🔁 다시 듣기</button>
                <button type="button" class="hint-chip-btn" data-dict-meaning="${item.id}">👁️ 뜻 힌트</button>
              </div>
              <div class="review-hint-text hidden" id="dictMeaning_${item.id}" style="margin-bottom:8px;">
                뜻: <strong>${escapeHtml(item.meaning)}</strong> (${escapeHtml(item.expression)})
              </div>
              <textarea
                class="review-textarea"
                rows="2"
                data-dict-input="${item.id}"
                placeholder="들리는 영어 문장을 그대로 받아적어 보세요..."
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
              ></textarea>
              <div class="review-item-feedback hidden" id="dictFb_${item.id}"></div>
            </div>
          `;
        })
        .join('');

      container.innerHTML = `
        ${renderModeTabs(container, totalBookmarked)}
        <div class="review-session-info">
          <span>${activePoolIds ? `🔥 틀린 문항 집중 재도전 (${items.length}개)` : `전체 북마크 ${items.length}문항 받아쓰기`}</span>
          ${activePoolIds ? '<button type="button" class="hint-chip-btn" id="resetPoolBtn">전체 문항 보기</button>' : ''}
        </div>
        <div id="reviewSummarySlot"></div>
        <div class="review-list">${cardsHtml}</div>
        <div class="review-submit-bar">
          <button type="button" class="btn-primary" id="submitDictationReviewBtn">🎧 받아쓰기 채점하기</button>
        </div>
      `;

      wireModeTabs(container);

      const resetBtn = container.querySelector('#resetPoolBtn');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          activePoolIds = null;
          lastResults = null;
          render(container);
        });
      }

      items.forEach((item) => {
        const targetSentence = (item.examples && item.examples.casual) || item.expression;

        container.querySelectorAll(`[data-dict-play="${item.id}"]`).forEach((btn) => {
          btn.addEventListener('click', () => {
            const rate = parseFloat(btn.dataset.rate) || 1.0;
            dictationRates[item.id] = rate;
            TTS.speak(targetSentence, rate, btn, getVoiceURI());
          });
        });

        container.querySelector(`[data-dict-replay="${item.id}"]`)?.addEventListener('click', (e) => {
          const rate = dictationRates[item.id] || 1.0;
          TTS.speak(targetSentence, rate, e.currentTarget, getVoiceURI());
        });

        container.querySelector(`[data-dict-meaning="${item.id}"]`)?.addEventListener('click', () => {
          const hintEl = container.querySelector(`#dictMeaning_${item.id}`);
          if (hintEl) hintEl.classList.toggle('hidden');
        });
      });

      container.querySelector('#submitDictationReviewBtn').addEventListener('click', () => {
        const results = items.map((item) => {
          const targetSentence = (item.examples && item.examples.casual) || item.expression;
          const inputEl = container.querySelector(`[data-dict-input="${item.id}"]`);
          const evalRes = evaluateDictation(inputEl ? inputEl.value : '', targetSentence);
          return { item, ...evalRes };
        });

        const wrongIds = results.filter((r) => !r.isPerfect).map((r) => r.item.id);
        const perfectCount = results.length - wrongIds.length;
        const scoreAvg = results.length
          ? Math.round(results.reduce((acc, r) => acc + r.accuracy, 0) / results.length)
          : 0;

        results.forEach((r) => {
          const fbEl = container.querySelector(`#dictFb_${r.item.id}`);
          const targetHtml = r.targetDiff
            .map((w) => `<span class="diff-word ${w.status}">${escapeHtml(w.text)}</span>`)
            .join(' ');
          const userHtml = r.userDiff.length
            ? r.userDiff
                .map((w) => `<span class="diff-word ${w.status}">${escapeHtml(w.text)}</span>`)
                .join(' ')
            : '<span class="diff-word missed">(미입력)</span>';

          fbEl.classList.remove('hidden', 'ok', 'err');
          fbEl.classList.add(r.isPerfect ? 'ok' : 'err');
          fbEl.innerHTML = `
            <div class="fb-status">
              ${r.isPerfect ? '✅ 완벽해요!' : `🔍 정확도 ${r.accuracy}% (틀리거나 빠진 단어를 확인하세요)`}
            </div>
            <div class="dict-diff-grid">
              <div class="dict-diff-col">
                <div class="dict-diff-title">원문 (초록: 맞힘 · 주황: 놓친 단어)</div>
                <div class="dict-diff-words">${targetHtml}</div>
              </div>
              <div class="dict-diff-col">
                <div class="dict-diff-title">내 입력 (빨강: 틀림/추가)</div>
                <div class="dict-diff-words">${userHtml}</div>
              </div>
            </div>
            <div class="fb-tip" style="margin-top:6px;">
              <strong>${escapeHtml(r.item.expression)}</strong> · ${escapeHtml(r.item.meaning)}
              ${r.item.pronunciation && r.item.pronunciation.hangul ? ` · [${escapeHtml(r.item.pronunciation.hangul)}]` : ''}
            </div>
          `;
        });

        renderSummaryBanner(container, {
          mode: 'dictation',
          total: results.length,
          correct: perfectCount,
          scoreAvg,
          wrongIds
        });

        Storage.recordReviewSession({
          mode: 'dictation',
          reviewedIds: results.map((r) => r.item.id),
          wrongIds,
          scoreAvg
        });
        if (onStatsChange) onStatsChange();
      });
    }

    function renderSummaryBanner(container, { mode, total, correct, scoreAvg, wrongIds }) {
      const slot = container.querySelector('#reviewSummarySlot');
      if (!slot) return;
      const modeLabel = mode === 'blank' ? '빈칸넣기' : '받아쓰기';

      slot.innerHTML = `
        <div class="review-summary-banner">
          <div>
            <div style="font-weight:800;font-size:15px;">
              ${modeLabel} 결과: ${correct} / ${total} 정답 (평균 ${scoreAvg}%)
            </div>
            <div style="font-size:12.5px;color:var(--muted);margin-top:2px;">
              ${wrongIds.length ? `취약 문항 ${wrongIds.length}개가 기록되었어요.` : '모든 문항을 완벽하게 통과했어요! 🎉'}
            </div>
          </div>
          <div class="review-summary-actions">
            ${
              wrongIds.length
                ? `<button type="button" class="btn-primary btn-sm" id="retryWrongReviewBtn">🔥 틀린 것만 다시 풀기 (${wrongIds.length})</button>`
                : ''
            }
            <button type="button" class="btn-secondary btn-sm" id="retryAllReviewBtn">🔄 전체 다시 풀기</button>
          </div>
        </div>
      `;

      slot.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

      slot.querySelector('#retryWrongReviewBtn')?.addEventListener('click', () => {
        TTS.stop();
        activePoolIds = wrongIds.slice();
        render(container);
      });

      slot.querySelector('#retryAllReviewBtn')?.addEventListener('click', () => {
        TTS.stop();
        activePoolIds = null;
        render(container);
      });
    }

    function render(container) {
      if (!container) return;
      const saved = Storage.loadState();
      const allBookmarked = getExpressions().filter((e) => saved.bookmarks.includes(e.id));

      if (!allBookmarked.length) {
        container.innerHTML =
          '<p style="color:var(--muted);font-size:14px;padding:16px 0;">아직 북마크한 표현이 없어요. 퀴즈나 피드백 화면에서 ☆ 북마크를 눌러 저장해 보세요!</p>';
        return;
      }

      const items = getBookmarkedItems();
      const weakSet = new Set(Array.isArray(saved.weakIds) ? saved.weakIds : []);

      if (currentMode === 'blank') {
        renderBlankView(container, items, allBookmarked.length, weakSet);
      } else if (currentMode === 'dictation') {
        renderDictationView(container, items, allBookmarked.length, weakSet);
      } else {
        renderListView(container, allBookmarked, weakSet);
      }
    }

    return {
      render,
      setMode(mode) {
        currentMode = mode || 'list';
        activePoolIds = null;
      }
    };
  }

  window.VloglishReview = {
    createController,
    evaluateBlankAnswer,
    evaluateDictation
  };
})();
