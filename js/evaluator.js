/**
 * AI Feedback & Pronunciation Evaluator
 * Supports built-in smart evaluation (zero-config, always works)
 * AND optional Gemini / OpenAI API integration when the user supplies an API key.
 */
(function () {
  const GEMINI_MODEL_CACHE_PREFIX = 'vloglish_gemini_model_v1_';
  const geminiModelMemoryCache = new Map();

  function cleanApiKey(rawKey) {
    return String(rawKey || '')
      .replace(/[\r\n]+/g, '')
      .trim();
  }

  function hashApiKey(apiKey) {
    const str = cleanApiKey(apiKey);
    let hash = 5381;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) + hash + str.charCodeAt(i)) >>> 0;
    }
    const suffix = str.slice(-4).replace(/[^a-zA-Z0-9]/g, '');
    return `${hash.toString(16)}_${suffix}`;
  }

  function getModelCacheKey(apiKey) {
    return `${GEMINI_MODEL_CACHE_PREFIX}${hashApiKey(apiKey)}`;
  }

  function readGeminiModelCache(apiKey) {
    const key = getModelCacheKey(apiKey);
    if (geminiModelMemoryCache.has(key)) {
      return geminiModelMemoryCache.get(key);
    }
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.modelName) {
        geminiModelMemoryCache.set(key, parsed);
        return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return null;
  }

  function writeGeminiModelCache(apiKey, entry) {
    const key = getModelCacheKey(apiKey);
    geminiModelMemoryCache.set(key, entry);
    try {
      sessionStorage.setItem(key, JSON.stringify(entry));
    } catch {
      // ignore storage errors
    }
    return entry;
  }

  function clearGeminiModelCache(apiKey) {
    const key = getModelCacheKey(apiKey);
    geminiModelMemoryCache.delete(key);
    try {
      sessionStorage.removeItem(key);
    } catch {
      // ignore
    }
  }

  function formatModelShortName(modelName) {
    return String(modelName || '').replace(/^models\//i, '').trim();
  }

  function isExcludedSpecializedModel(lowerName) {
    return /(tts|image|imagen|embedding|thinking|audio|video|veo|live|computer-use|robotics|aqa|bison|gecko)/i.test(
      lowerName
    );
  }

  function extractGeminiVersionScore(shortName) {
    const match = String(shortName || '').match(/gemini-(\d+)(?:\.(\d+))?/i);
    if (!match) return 0;
    const major = Number(match[1]) || 0;
    const minor = Number(match[2]) || 0;
    return major * 100 + minor;
  }

  function extractStabilityScore(lowerName) {
    if (lowerName.includes('exp') || lowerName.includes('experimental')) return 1;
    if (lowerName.includes('preview')) return 2;
    return 3;
  }

  function rankGeminiModels(models) {
    const eligible = (Array.isArray(models) ? models : []).filter((m) => {
      if (!m || !m.name) return false;
      const methods = Array.isArray(m.supportedGenerationMethods)
        ? m.supportedGenerationMethods
        : [];
      return methods.includes('generateContent');
    });

    const scored = eligible.map((m) => {
      const fullName = String(m.name).startsWith('models/')
        ? String(m.name)
        : `models/${m.name}`;
      const shortName = formatModelShortName(fullName);
      const lower = shortName.toLowerCase();
      const specialized = isExcludedSpecializedModel(lower);
      const isPro = /(^|[-_/])pro($|[-_/])/i.test(lower);

      let tier = 4;
      if (lower.includes('flash-lite') && !specialized && !isPro) {
        tier = 1;
      } else if (lower.includes('flash') && !specialized && !isPro) {
        tier = 2;
      } else if (!specialized) {
        tier = 3;
      }

      return {
        modelName: fullName,
        shortName,
        tier,
        versionScore: extractGeminiVersionScore(shortName),
        stabilityScore: extractStabilityScore(lower)
      };
    });

    scored.sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (b.versionScore !== a.versionScore) return b.versionScore - a.versionScore;
      if (b.stabilityScore !== a.stabilityScore) return b.stabilityScore - a.stabilityScore;
      return b.shortName.localeCompare(a.shortName);
    });

    return scored;
  }

  async function fetchGeminiModelsList(apiKey) {
    const baseUrl = 'https://generativelanguage.googleapis.com/v1beta/models';

    // 1st attempt: x-goog-api-key header
    let headerErr = null;
    try {
      const res = await fetch(baseUrl, {
        method: 'GET',
        headers: {
          'x-goog-api-key': apiKey
        }
      });
      if (res.ok) {
        const json = await res.json();
        return { models: json.models || [], authMode: 'header' };
      }
      headerErr = await buildApiHttpError(res, 'Gemini', { model: 'models.list', apiKey });
    } catch (err) {
      headerErr = err;
    }

    // 2nd attempt: ?key=... query fallback
    const queryUrl = `${baseUrl}?key=${encodeURIComponent(apiKey)}`;
    const resQuery = await fetch(queryUrl, { method: 'GET' });
    if (resQuery.ok) {
      const json = await resQuery.json();
      return { models: json.models || [], authMode: 'query' };
    }
    const queryErr = await buildApiHttpError(resQuery, 'Gemini', {
      model: 'models.list',
      apiKey
    });
    throw headerErr && headerErr.httpStatus ? headerErr : queryErr;
  }

  /**
   * Dynamically discover and cache the best available Gemini model for the given API key.
   */
  async function resolveGeminiModel(
    rawApiKey,
    { forceRefresh = false, excludeModels = [] } = {}
  ) {
    const apiKey = cleanApiKey(rawApiKey);
    if (!apiKey) {
      throw new Error('[Gemini 오류: API 키가 비어 있습니다.]');
    }

    const excludeSet = new Set(
      (Array.isArray(excludeModels) ? excludeModels : []).map((m) => String(m))
    );

    if (!forceRefresh) {
      const cached = readGeminiModelCache(apiKey);
      if (cached && cached.modelName && !excludeSet.has(cached.modelName)) {
        return cached;
      }
    }

    const { models, authMode } = await fetchGeminiModelsList(apiKey);
    const ranked = rankGeminiModels(models);
    const picked = ranked.find((item) => !excludeSet.has(item.modelName));

    if (!picked) {
      throw new Error(
        '[Gemini 오류: 이 API 키로 generateContent를 지원하는 사용 가능한 모델을 찾을 수 없습니다.]'
      );
    }

    const entry = {
      modelName: picked.modelName,
      shortName: picked.shortName,
      authMode,
      candidates: ranked.map((r) => r.modelName),
      fetchedAt: Date.now()
    };
    return writeGeminiModelCache(apiKey, entry);
  }

  function validateAiConfig(aiConfig) {
    const provider = String(aiConfig?.provider || 'builtin').trim();
    const apiKey = cleanApiKey(aiConfig?.apiKey);

    if (provider === 'gemini') {
      if (!apiKey) {
        return {
          valid: false,
          code: 'empty_gemini_key',
          provider: 'gemini',
          apiKey: '',
          message: 'Gemini API 키가 비어 있습니다. 설정에서 API 키를 입력해 주세요.'
        };
      }
      return { valid: true, code: 'ok', provider: 'gemini', apiKey };
    }

    if (provider === 'openai') {
      if (!apiKey) {
        return {
          valid: false,
          code: 'empty_openai_key',
          provider: 'openai',
          apiKey: '',
          message: 'OpenAI API 키가 비어 있습니다. 설정에서 API 키를 입력해 주세요.'
        };
      }
      return { valid: true, code: 'ok', provider: 'openai', apiKey };
    }

    // provider === 'builtin': if user still saved an API key, auto-detect provider
    if (apiKey) {
      if (apiKey.startsWith('sk-')) {
        return { valid: true, code: 'ok', provider: 'openai', apiKey };
      }
      return { valid: true, code: 'ok', provider: 'gemini', apiKey };
    }

    return { valid: true, code: 'builtin', provider: 'builtin', apiKey: '' };
  }

  async function buildApiHttpError(res, providerLabel, { model = '', apiKey = '' } = {}) {
    let rawBody = '';
    let detail = '';
    try {
      rawBody = await res.text();
      if (rawBody) {
        try {
          const errJson = JSON.parse(rawBody);
          detail = errJson?.error?.message || errJson?.message || rawBody.slice(0, 260);
        } catch {
          detail = rawBody.replace(/\s+/g, ' ').trim().slice(0, 260);
        }
      }
    } catch {
      rawBody = '';
    }

    const statusText = res.statusText ? ` ${res.statusText}` : '';
    const modelPart = model ? ` (${model})` : '';
    const baseMsg = detail
      ? `[${providerLabel} 오류 ${res.status}${modelPart}: ${detail}]`
      : `[${providerLabel} 오류 ${res.status}${statusText}${modelPart}]`;

    const isAqTokenAuthError =
      providerLabel === 'Gemini' &&
      apiKey.startsWith('AQ.') &&
      (res.status === 400 || res.status === 401 || res.status === 403);

    const hint = isAqTokenAuthError
      ? ' ※ AQ. 접두사 키가 Gemini REST 엔드포인트(generativelanguage.googleapis.com / x-goog-api-key)에서 거부되었습니다. 일반 Google AI Studio REST API 키(AIza...)가 아니라 Vertex AI·특정 SDK/게이트웨이 전용 토큰일 수 있으니 키 발급처를 확인해 주세요.'
      : '';

    const err = new Error(baseMsg + hint);
    err.errorType = 'api_http';
    err.httpStatus = res.status;
    err.apiMessage = detail;
    err.rawBody = rawBody;
    err.model = model;
    err.provider = providerLabel.toLowerCase();
    err.isAqTokenAuthError = isAqTokenAuthError;

    console.error(`[VloglishEvaluator] ${baseMsg}`, {
      status: res.status,
      model,
      isAqTokenAuthError,
      rawBody
    });

    return err;
  }

  const BATCH_EXPRESSION_RESPONSE_SCHEMA = {
    type: 'ARRAY',
    items: {
      type: 'OBJECT',
      properties: {
        expression: { type: 'STRING' },
        ipa: { type: 'STRING' },
        meaning: { type: 'STRING' },
        level: { type: 'STRING', enum: ['beginner', 'intermediate'] },
        konglish: { type: 'STRING' },
        contextTag: { type: 'STRING' },
        contextDesc: { type: 'STRING' },
        sourceQuote: { type: 'STRING' },
        prompts: { type: 'ARRAY', items: { type: 'STRING' } },
        examples: {
          type: 'OBJECT',
          properties: {
            casual: { type: 'STRING' },
            textbook: { type: 'STRING' },
            casualAlt: { type: 'STRING' }
          },
          required: ['casual', 'textbook']
        },
        pronunciation: {
          type: 'OBJECT',
          properties: {
            hangul: { type: 'STRING' },
            tip: { type: 'STRING' }
          },
          required: ['hangul', 'tip']
        },
        grammarNote: { type: 'STRING' },
        keywords: { type: 'ARRAY', items: { type: 'STRING' } }
      },
      required: ['expression', 'meaning', 'level', 'examples', 'prompts']
    }
  };

  async function postGeminiGenerateContent(
    modelName,
    promptText,
    apiKey,
    authMode,
    { responseSchema = null, maxOutputTokens = 8192, temperature = 0.3 } = {}
  ) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/${modelName}:generateContent`;
    const generationConfig = {
      responseMimeType: 'application/json',
      temperature,
      maxOutputTokens
    };
    if (responseSchema) {
      generationConfig.responseSchema = responseSchema;
    }

    const body = JSON.stringify({
      contents: [{ parts: [{ text: promptText }] }],
      generationConfig
    });

    if (authMode === 'query') {
      return await fetch(`${endpoint}?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body
      });
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body
    });

    // If header auth failed with 401/403, try ?key= query fallback once before giving up
    if (!res.ok && (res.status === 401 || res.status === 403)) {
      const retryRes = await fetch(`${endpoint}?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body
      });
      if (retryRes.ok) return retryRes;
    }

    return res;
  }

  async function callGeminiJson(
    promptText,
    rawApiKey,
    { responseSchema = null, parseMode = 'auto', maxOutputTokens = 8192 } = {}
  ) {
    const apiKey = cleanApiKey(rawApiKey);
    const excluded = [];
    let useSchema = Boolean(responseSchema);

    for (let attempt = 0; attempt < 3; attempt++) {
      const resolved = await resolveGeminiModel(apiKey, {
        forceRefresh: attempt > 0 && excluded.length > 0,
        excludeModels: excluded
      });

      const res = await postGeminiGenerateContent(
        resolved.modelName,
        promptText,
        apiKey,
        resolved.authMode,
        {
          responseSchema: useSchema ? responseSchema : null,
          maxOutputTokens
        }
      );

      if (!res.ok) {
        const err = await buildApiHttpError(res, 'Gemini', {
          model: resolved.shortName,
          apiKey
        });
        // If a specific model rejects responseSchema with 400, retry cleanly without schema
        if (res.status === 400 && useSchema && /schema|responseSchema|invalid/i.test(err.apiMessage || '')) {
          console.warn(
            `[VloglishEvaluator] ${resolved.modelName} rejected responseSchema; retrying with responseMimeType only...`
          );
          useSchema = false;
          continue;
        }
        if (res.status === 404 && excluded.length === 0) {
          console.warn(
            `[VloglishEvaluator] ${resolved.modelName} returned 404; clearing cache and retrying with next available model...`
          );
          clearGeminiModelCache(apiKey);
          excluded.push(resolved.modelName);
          continue;
        }
        throw err;
      }

      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) {
        const emptyErr = new Error(
          `[Gemini 오류 200 (${resolved.shortName}): 응답 본문이 비어 있습니다.]`
        );
        emptyErr.errorType = 'api_http';
        emptyErr.httpStatus = 200;
        emptyErr.model = resolved.shortName;
        throw emptyErr;
      }

      if (parseMode === 'loose_array') {
        const loose = parseLooseJsonArray(text);
        return {
          model: resolved.shortName,
          modelName: resolved.modelName,
          parsed: loose.items,
          recovered: loose.recovered,
          recoveryNote: loose.recoveryNote,
          rawText: text
        };
      }

      return {
        model: resolved.shortName,
        modelName: resolved.modelName,
        parsed: parseJsonSafe(text),
        recovered: false,
        recoveryNote: '',
        rawText: text
      };
    }

    throw new Error('[Gemini 오류: 사용 가능한 모델 호출에 실패했습니다.]');
  }

  function normalize(str) {
    return (str || '')
      .toLowerCase()
      .replace(/[’']/g, "'")
      .replace(/[^a-z0-9'\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function evaluateSingleLocal(item, userAnswer, promptIndex) {
    const raw = (userAnswer || '').trim();
    const norm = normalize(raw);
    const recommendedCasual =
      promptIndex === 1 && item.examples.casualAlt
        ? item.examples.casualAlt
        : item.examples.casual;
    const recommendedTextbook = item.examples.textbook;

    if (!raw) {
      return {
        id: item.id,
        status: 'retry',
        score: 0,
        userSentence: '(미작성)',
        recommendedCasual,
        recommendedTextbook,
        feedback: `아직 문장을 작성하지 않았어요. 오늘의 핵심 표현 "${item.expression}"(${item.meaning})을 넣어서 가볍게 한 문장 만들어 보세요! ${item.grammarNote}`,
        pronunciation: item.pronunciation
      };
    }

    const usedKeyword = (item.keywords || [item.expression.toLowerCase()]).some((kw) =>
      norm.includes(normalize(kw))
    );
    const usedKonglish = item.konglish
      ? item.konglish
          .split('/')
          .map((k) => normalize(k))
          .some((k) => k && norm.includes(k))
      : false;

    const wordCount = norm.split(' ').filter(Boolean).length;
    const hasEndingPunct = /[.!?]$/.test(raw);
    const startsUpper = /^[A-Z]/.test(raw);

    let score = 50;
    const feedbackParts = [];

    if (usedKeyword) {
      score += 35;
      feedbackParts.push(
        `핵심 표현 "${item.expression}"을 문맥에 맞게 잘 활용했어요!`
      );
    } else {
      score -= 10;
      feedbackParts.push(
        `이번 문장에서는 핵심 표현 "${item.expression}"이 보이지 않아요. 직역 대신 "${item.expression}"을 중심에 두고 말해보면 훨씬 원어민스러워집니다.`
      );
    }

    if (usedKonglish) {
      score -= 15;
      feedbackParts.push(
        `피해야 할 콩글리시("${item.konglish}")가 포함되어 있어요. 원어민 브이로그에서는 대신 "${item.expression}"을 쓰는 것이 훨씬 자연스럽습니다.`
      );
    }

    if (wordCount >= 4) {
      score += 10;
    } else {
      feedbackParts.push(
        '단어 몇 개만 나열하기보다 주어·동사가 갖춰진 짧은 문장으로 말하면 쉐도잉 효과가 훨씬 좋아요.'
      );
    }

    if (hasEndingPunct && startsUpper) {
      score += 5;
    } else if (!startsUpper || !hasEndingPunct) {
      feedbackParts.push('문장 첫 글자 대문자와 마침표/느낌표(.) 마무리도 챙겨보세요.');
    }

    score = Math.max(20, Math.min(100, score));
    const status = score >= 85 ? 'great' : score >= 60 ? 'good' : 'retry';

    feedbackParts.push(item.grammarNote);

    return {
      id: item.id,
      status,
      score,
      userSentence: raw,
      recommendedCasual,
      recommendedTextbook,
      feedback: feedbackParts.join(' '),
      pronunciation: {
        ...item.pronunciation,
        visual: buildVisualPronunciation(
          recommendedCasual,
          item.pronunciation,
          item.expression
        )
      }
    };
  }

  const REDUCED_FUNCTION_WORDS = new Set([
    'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them',
    'my', 'your', 'his', 'its', 'our', 'their', 'is', 'am', 'are', 'was', 'were',
    'be', 'been', 'being', 'do', 'does', 'did', 'have', 'has', 'had', 'will', 'would',
    'can', 'could', 'should', 'shall', 'may', 'might', 'must', 'a', 'an', 'the',
    'to', 'of', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'as', 'into', 'onto',
    'and', 'or', 'but', 'so', 'if', 'that', 'this', 'than', 'uh', 'um', 'oh', 'well',
    'just', 'kinda', 'sorta', 'gonna', 'wanna', 'gotta', 'im', "i'm", "it's", "that's",
    "there's", "you're", "we're", "they're", "don't", "didn't", "can't", "won't"
  ]);

  function normalizeCompareWord(word) {
    return String(word || '')
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .replace(/[^a-z0-9']/g, '');
  }

  function extractNormalizedWords(text) {
    return String(text || '')
      .trim()
      .split(/\s+/)
      .map(normalizeCompareWord)
      .filter(Boolean);
  }

  function normalizePronRole(rawRole, hasLink) {
    const r = String(rawRole || '').toLowerCase().trim();
    if (r === 'stress') return 'stress';
    if (r === 'weak' || r === 'reduced') return 'weak';
    if (r === 'link') return 'link';
    return hasLink ? 'link' : 'normal';
  }

  function isVisualAlignedWithSentence(tokens, sentence) {
    const sentenceWords = extractNormalizedWords(sentence);
    if (!sentenceWords.length) return tokens.length > 0;
    const visualWords = [];
    tokens.forEach((t) => {
      extractNormalizedWords(t.en).forEach((w) => visualWords.push(w));
    });
    if (visualWords.length !== sentenceWords.length) return false;
    for (let i = 0; i < sentenceWords.length; i++) {
      if (visualWords[i] !== sentenceWords[i]) return false;
    }
    return true;
  }

  function sanitizePronVisual(rawVisual, sentence = '') {
    const arr = Array.isArray(rawVisual)
      ? rawVisual
      : rawVisual && Array.isArray(rawVisual.tokens)
      ? rawVisual.tokens
      : null;
    if (!arr || !arr.length) return null;

    const cleaned = arr
      .filter((t) => t && typeof t === 'object' && String(t.en || t.text || '').trim())
      .map((t, idx) => {
        const en = String(t.en || t.text || '').trim();
        const role = normalizePronRole(t.role, Boolean(t.linkNext) || /\s/.test(en));
        const stress = typeof t.stress === 'boolean' ? t.stress : role === 'stress';
        const pitch =
          t.pitch === 'rise-fall' || t.pitch === 'rise' || t.pitch === 'fall'
            ? t.pitch
            : stress
            ? 'rise-fall'
            : 'none';
        return {
          id: String(t.id || `pv-${idx}`).trim(),
          en,
          ko: String(t.ko || '').trim(),
          stress,
          role,
          stressPart: String(t.stressPart || '').trim(),
          koStressPart: String(t.koStressPart || '').trim(),
          linkNext: Boolean(t.linkNext),
          pitch,
          label: String(t.label || '').trim()
        };
      });

    if (!cleaned.length) return null;
    if (sentence && !isVisualAlignedWithSentence(cleaned, sentence)) {
      return null;
    }
    return cleaned;
  }

  function guessStressPart(word) {
    const clean = String(word || '').replace(/[^a-zA-Z']/g, '');
    if (clean.length <= 5) return '';
    const match = word.match(/^([^aeiouyAEIOUY]*[aeiouyAEIOUY]+[^aeiouyAEIOUY]?)/);
    if (match && match[1] && match[1].length < clean.length - 1) {
      return match[1];
    }
    return '';
  }

  function shouldLinkWords(currWord, nextWord) {
    const c = String(currWord || '').replace(/[^a-zA-Z']/g, '').toLowerCase();
    const n = String(nextWord || '').replace(/[^a-zA-Z']/g, '').toLowerCase();
    if (!c || !n) return false;
    if (/[,.?!;]$/.test(currWord)) return false;
    const endsConsonant = /[bcdfghjklmnpqrstvwxz]$/.test(c);
    const startsVowelOrWeak = /^[aeiouy]/.test(n) || /^(him|her|his|have|has|had|you|your)$/.test(n);
    return endsConsonant && startsVowelOrWeak;
  }

  function buildVisualPronunciationFallback(sentence, pronunciation, expression) {
    const rawSentence = String(sentence || '').trim();
    const words = rawSentence ? rawSentence.split(/\s+/).filter(Boolean) : [];
    if (!words.length) return [];

    const exprWordsList = String(expression || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s']/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    const exprWords = new Set(exprWordsList.filter((w) => w.length > 2));

    const hangulRaw = String((pronunciation && pronunciation.hangul) || '')
      .replace(/[\[\]]/g, '')
      .trim();
    const koParts = hangulRaw ? hangulRaw.split(/[\s,]+/).filter(Boolean) : [];

    // Group liaison pairs (e.g. "head out", "reach out", "hang out", "if you")
    // when Hangul pronunciation has fewer space-separated chunks than English words.
    const groups = words.map((w) => [w]);
    const needMerges =
      koParts.length > 0 && koParts.length < words.length
        ? words.length - koParts.length
        : 0;

    if (needMerges > 0) {
      let mergesDone = 0;
      const candidates = [];
      for (let i = 0; i < words.length - 1; i++) {
        if (shouldLinkWords(words[i], words[i + 1])) {
          const cNorm = normalizeCompareWord(words[i]);
          const nNorm = normalizeCompareWord(words[i + 1]);
          const inExpr = exprWordsList.includes(cNorm) && exprWordsList.includes(nNorm);
          const isCommonPair =
            /^(out|up|on|in|off|away|over|down|around|it|you|a|an|to|of)$/.test(nNorm);
          const priority = (inExpr ? 4 : 0) + (isCommonPair ? 2 : 0) + 1;
          candidates.push({ idx: i, priority });
        }
      }
      candidates.sort((a, b) => b.priority - a.priority || a.idx - b.idx);

      const mergedIndices = new Set();
      for (const cand of candidates) {
        if (mergesDone >= needMerges) break;
        if (mergedIndices.has(cand.idx) || mergedIndices.has(cand.idx + 1)) continue;
        mergedIndices.add(cand.idx);
        mergedIndices.add(cand.idx + 1);
        mergesDone++;
      }

      if (mergesDone > 0) {
        groups.length = 0;
        for (let i = 0; i < words.length; i++) {
          if (mergedIndices.has(i) && i + 1 < words.length && mergedIndices.has(i + 1)) {
            // Check if i was actually paired with i+1 by ensuring i wasn't already second of a pair
            groups.push([words[i], words[i + 1]]);
            i++;
          } else {
            groups.push([words[i]]);
          }
        }
      }
    }

    const tokens = groups.map((grp, idx) => {
      const en = grp.join(' ');
      const isLinkedGroup = grp.length > 1;
      const cleanParts = grp.map((w) => w.replace(/[^a-zA-Z']/g, '').toLowerCase());
      const allReduced = cleanParts.every(
        (c) => REDUCED_FUNCTION_WORDS.has(c) && !exprWords.has(c)
      );
      const hasExprWord = cleanParts.some((c) => exprWords.has(c));
      const hasContent = cleanParts.some((c) => !REDUCED_FUNCTION_WORDS.has(c) && c.length >= 3);

      let role = 'normal';
      let stress = false;
      if (isLinkedGroup) {
        role = 'link';
        stress = hasExprWord || hasContent;
      } else if (allReduced) {
        role = 'weak';
      } else if (hasExprWord || (hasContent && (idx >= groups.length - 2 || cleanParts[0].length >= 5))) {
        role = 'stress';
        stress = true;
      }

      const nextFirst = idx < groups.length - 1 ? groups[idx + 1][0] : '';
      const linkNext = !isLinkedGroup && idx < groups.length - 1 && shouldLinkWords(grp[grp.length - 1], nextFirst);

      return {
        id: `pv-${idx}`,
        en,
        ko: '',
        stress,
        role,
        stressPart: stress ? guessStressPart(en) : '',
        koStressPart: '',
        linkNext,
        pitch: stress ? (idx === groups.length - 1 ? 'fall' : 'rise-fall') : 'none',
        label: ''
      };
    });

    if (!tokens.some((t) => t.stress) && tokens.length) {
      const last = tokens[tokens.length - 1];
      last.stress = true;
      if (last.role !== 'link') last.role = 'stress';
      last.pitch = 'rise-fall';
    }

    let runStart = -1;
    for (let i = 0; i <= tokens.length; i++) {
      const isWeak = i < tokens.length && tokens[i].role === 'weak';
      if (isWeak && runStart === -1) {
        runStart = i;
      } else if (!isWeak && runStart !== -1) {
        const len = i - runStart;
        if (len >= 2) {
          const lbl = runStart === 0 ? '전반부 가속화 (빠르게)' : '약화·빠르게';
          for (let j = runStart; j < i; j++) tokens[j].label = lbl;
        }
        runStart = -1;
      }
    }

    // Strict 1:1 Hangul mapping only when token count matches koParts count exactly.
    // Never use index-ratio slicing, which causes shifted mismatches like "I'm -> 올라잇".
    if (koParts.length === tokens.length) {
      tokens.forEach((t, i) => {
        t.ko = koParts[i];
      });
    }

    return tokens;
  }

  function buildVisualPronunciation(sentence, pronunciation, expression) {
    const valid = sanitizePronVisual(pronunciation && pronunciation.visual, sentence);
    if (valid) return valid;
    return buildVisualPronunciationFallback(sentence, pronunciation, expression);
  }

  async function evaluateWithGemini(items, answers, promptIndex, apiKey) {
    const payload = items.map((item, idx) => ({
      id: item.id,
      expression: item.expression,
      meaning: item.meaning,
      konglishTrap: item.konglish,
      koreanPrompt: item.prompts[promptIndex] || item.prompts[0],
      userAnswer: answers[idx] || ''
    }));

    const systemPrompt = `너는 한국인 학습자를 돕는 원어민 영어 브이로그(Vloglish) 튜터야.
아래 5개 문항에 대해 JSON 배열로만 응답해. 각 원소는 다음 필드를 가져야 해:
- id (string)
- status ("great" | "good" | "retry")
- score (0~100 정수)
- recommendedCasual (자연스러운 원어민 구어체 문장 1개)
- recommendedTextbook (교재 핵심 예문 스타일 문장 1개)
- feedback (문법·어휘·뉘앙스 맞춤 피드백 한국어 2~3문장)
- hangulPron (연음을 반영한 한글 발음 표기)
- pronTip (원어민 연음 포인트 팁 한국어 1~2문장)
- pronVisual (recommendedCasual 문장의 원어민 강세·약화·연음 1:1 정렬 배열. 연음 구간은 "head out"처럼 한 항목으로 묶고 모든 단어를 순서대로 누락 없이 포함. 각 원소: { "id": "pv-0", "en": "단어 또는 연음그룹", "ko": "정확한 한글발음", "stress": true|false, "role": "stress"|"weak"|"link"|"normal", "stressPart": "강세음절(선택)", "koStressPart": "한글강세음절(선택)", "linkNext": true|false, "pitch": "rise-fall"|"rise"|"fall"|"none", "label": "전반부 가속화 (빠르게)" 등 연속 약화구간 라벨(없으면 "") })
데이터: ${JSON.stringify(payload)}`;

    const { parsed } = await callGeminiJson(systemPrompt, apiKey);
    return items.map((item, idx) => {
      const r = parsed[idx] || {};
      const casualSentence = r.recommendedCasual || item.examples.casual;
      const hangul = r.hangulPron || item.pronunciation.hangul;
      const tip = r.pronTip || item.pronunciation.tip;
      const visual = buildVisualPronunciation(
        casualSentence,
        { hangul, tip, visual: r.pronVisual },
        item.expression
      );
      return {
        id: item.id,
        status: r.status || 'good',
        score: Number(r.score) || 75,
        userSentence: (answers[idx] || '').trim() || '(미작성)',
        recommendedCasual: casualSentence,
        recommendedTextbook: r.recommendedTextbook || item.examples.textbook,
        feedback: r.feedback || item.grammarNote,
        pronunciation: {
          hangul,
          tip,
          visual
        }
      };
    });
  }

  async function evaluateWithOpenAI(items, answers, promptIndex, apiKey) {
    const payload = items.map((item, idx) => ({
      id: item.id,
      expression: item.expression,
      meaning: item.meaning,
      konglishTrap: item.konglish,
      koreanPrompt: item.prompts[promptIndex] || item.prompts[0],
      userAnswer: answers[idx] || ''
    }));

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You are a Vloglish English tutor for Korean learners. Return JSON with key "results" containing an array of 5 objects with keys: id, status ("great"|"good"|"retry"), score (0-100), recommendedCasual, recommendedTextbook, feedback (Korean), hangulPron, pronTip (Korean), pronVisual (1:1 aligned array of {id, en, ko, stress, role: "stress"|"weak"|"link"|"normal", stressPart, koStressPart, linkNext, pitch: "rise-fall"|"rise"|"fall"|"none", label} covering all words of recommendedCasual in exact order, grouping liaison pairs like "head out" into one item).'
          },
          { role: 'user', content: JSON.stringify(payload) }
        ]
      })
    });
    if (!res.ok) throw await buildApiHttpError(res, 'OpenAI', { model: 'gpt-4o-mini', apiKey });
    const data = await res.json();
    const parsed = parseJsonSafe(data.choices[0].message.content);
    const arr = parsed.results || [];
    return items.map((item, idx) => {
      const r = arr[idx] || {};
      const casualSentence = r.recommendedCasual || item.examples.casual;
      const hangul = r.hangulPron || item.pronunciation.hangul;
      const tip = r.pronTip || item.pronunciation.tip;
      const visual = buildVisualPronunciation(
        casualSentence,
        { hangul, tip, visual: r.pronVisual },
        item.expression
      );
      return {
        id: item.id,
        status: r.status || 'good',
        score: Number(r.score) || 75,
        userSentence: (answers[idx] || '').trim() || '(미작성)',
        recommendedCasual: casualSentence,
        recommendedTextbook: r.recommendedTextbook || item.examples.textbook,
        feedback: r.feedback || item.grammarNote,
        pronunciation: {
          hangul,
          tip,
          visual
        }
      };
    });
  }

  async function evaluateQuiz(items, answers, promptIndex, aiConfig) {
    const validation = validateAiConfig(aiConfig);
    let fallbackError = null;

    if (!validation.valid) {
      fallbackError = validation.message;
    } else if (aiConfig?.provider === 'gemini' && validation.apiKey) {
      try {
        const results = await evaluateWithGemini(items, answers, promptIndex, validation.apiKey);
        return { mode: 'gemini', results, fallbackError: null };
      } catch (err) {
        console.warn('Gemini fallback to local evaluator:', err);
        fallbackError = err.message;
      }
    } else if (aiConfig?.provider === 'openai' && validation.apiKey) {
      try {
        const results = await evaluateWithOpenAI(items, answers, promptIndex, validation.apiKey);
        return { mode: 'openai', results, fallbackError: null };
      } catch (err) {
        console.warn('OpenAI fallback to local evaluator:', err);
        fallbackError = err.message;
      }
    }

    const results = items.map((item, idx) =>
      evaluateSingleLocal(item, answers[idx], promptIndex)
    );
    return { mode: 'builtin', results, fallbackError };
  }

  function resolveAiProvider(aiConfig) {
    const validation = validateAiConfig(aiConfig);
    if (!validation.valid) return null;
    if (validation.provider === 'gemini' || validation.provider === 'openai') {
      return { provider: validation.provider, apiKey: validation.apiKey };
    }
    return null;
  }

  function buildFallbackExpression(input) {
    const expr = String(input.expression || '').trim();
    const level = input.level === 'beginner' ? 'beginner' : 'intermediate';
    const contextTag = String(input.contextTag || '일상').trim() || '일상';
    const meaning =
      String(input.meaning || '').trim() || `"${expr}"의 원어민 실전 의미`;
    const userCasual = String(input.casualExample || '').trim();
    const userTextbook = String(input.textbookExample || '').trim();
    const userKonglish = String(input.konglish || '').trim();

    let defaultCasual = `Honestly, I'd probably just ${expr} in that situation.`;
    let defaultTextbook = `In this context, native speakers frequently use the expression "${expr}".`;
    let defaultAlt = `Wait, did you really ${expr} yesterday?`;

    if (contextTag.includes('뉴스') || contextTag.includes('CNN')) {
      defaultCasual = `Did you hear them say "${expr}" on the news earlier?`;
      defaultTextbook = `Analysts noted that leaders had to ${expr} following the latest report.`;
      defaultAlt = `Everyone online is talking about how they ${expr}.`;
    } else if (contextTag.includes('비즈니스')) {
      defaultCasual = `Let's ${expr} before the meeting wraps up.`;
      defaultTextbook = `Our team agreed to ${expr} ahead of next quarter's deadline.`;
      defaultAlt = `Can we ${expr} once everyone is on board?`;
    } else if (contextTag.includes('유튜브')) {
      defaultCasual = `You guys, I literally had to ${expr} today!`;
      defaultTextbook = `In today's episode, we're going to explore how to ${expr} naturally.`;
      defaultAlt = `Let me know in the comments if you also ${expr}.`;
    }

    const casual = userCasual || defaultCasual;
    const textbook = userTextbook || defaultTextbook;
    const casualAlt = userCasual ? textbook : defaultAlt;

    const exprLower = expr.toLowerCase();
    const keywords = Array.from(
      new Set([exprLower, exprLower.replace(/[’']/g, "'"), exprLower.replace(/[’']/g, '')])
    ).filter(Boolean);

    return {
      level,
      expression: expr,
      ipa: '',
      meaning,
      konglish: userKonglish || '직역 표현 주의',
      contextTag,
      contextDesc: `${contextTag} 상황에서 원어민이 자주 사용하는 실전 표현이에요.`,
      prompts: [
        `${contextTag} 상황에서 "${meaning}"라는 뜻으로 핵심 표현을 넣어 자연스럽게 말해보세요.`,
        `친구나 동료에게 "${meaning}"의 뉘앙스를 살려 짧고 자연스러운 영어 문장을 만들어 보세요.`
      ],
      examples: {
        casual,
        textbook,
        casualAlt
      },
      pronunciation: {
        hangul: expr,
        tip: '원어민 TTS(0.75x / 1.0x)와 아래 YouGlish·YouTube 링크로 실제 강세와 연음을 따라 말해 보세요.'
      },
      grammarNote: `"${expr}"은(는) "${meaning}"의 뜻으로 실제 원어민 대화·콘텐츠에서 자주 쓰이는 표현입니다.`,
      keywords
    };
  }

  function mergeGeneratedExpression(input, generated) {
    const fallback = buildFallbackExpression(input);
    const g = generated && typeof generated === 'object' ? generated : {};
    const gExamples = g.examples && typeof g.examples === 'object' ? g.examples : {};
    const gPron = g.pronunciation && typeof g.pronunciation === 'object' ? g.pronunciation : {};
    const gPrompts = Array.isArray(g.prompts)
      ? g.prompts.map((p) => String(p || '').trim()).filter(Boolean)
      : [];

    const userMeaning = String(input.meaning || '').trim();
    const userCasual = String(input.casualExample || '').trim();
    const userTextbook = String(input.textbookExample || '').trim();
    const userKonglish = String(input.konglish || '').trim();

    const casual = userCasual || String(gExamples.casual || g.casualExample || '').trim() || fallback.examples.casual;
    const textbook = userTextbook || String(gExamples.textbook || g.textbookExample || '').trim() || fallback.examples.textbook;
    const casualAlt = String(gExamples.casualAlt || '').trim() || textbook || casual;

    const rawKeywords = Array.isArray(g.keywords)
      ? g.keywords.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean)
      : [];
    const keywords = Array.from(new Set([...fallback.keywords, ...rawKeywords]));

    return {
      level: fallback.level,
      expression: fallback.expression,
      ipa: String(g.ipa || '').trim(),
      meaning: userMeaning || String(g.meaning || '').trim() || fallback.meaning,
      konglish: userKonglish || String(g.konglish || '').trim() || fallback.konglish,
      contextTag: fallback.contextTag,
      contextDesc: String(g.contextDesc || '').trim() || fallback.contextDesc,
      prompts: [
        gPrompts[0] || fallback.prompts[0],
        gPrompts[1] || fallback.prompts[1]
      ],
      examples: {
        casual,
        textbook,
        casualAlt
      },
      pronunciation: {
        hangul: String(gPron.hangul || g.hangulPron || '').trim() || fallback.pronunciation.hangul,
        tip: String(gPron.tip || g.pronTip || '').trim() || fallback.pronunciation.tip,
        visual: buildVisualPronunciation(
          casual,
          {
            hangul: String(gPron.hangul || g.hangulPron || '').trim() || fallback.pronunciation.hangul,
            tip: String(gPron.tip || g.pronTip || '').trim() || fallback.pronunciation.tip,
            visual: gPron.visual || g.pronVisual
          },
          fallback.expression
        )
      },
      grammarNote: String(g.grammarNote || '').trim() || fallback.grammarNote,
      keywords
    };
  }

  function buildExpressionGeneratorPrompt(input) {
    const levelKo = input.level === 'beginner' ? '기초' : '중급';
    return `너는 한국인 학습자를 위한 원어민 영어 표현 데이터베이스 편집자야.
사용자가 입력한 영어 단어/숙어를 바탕으로, 실제 미국·영국 유튜브/브이로그/뉴스(CNN·BBC)/일상 대화에서 원어민이 자주 쓰는 자연스러운 학습 데이터를 JSON 객체 하나만 반환해.

입력 정보:
- expression: "${input.expression}"
- userMeaning (비어 있으면 네가 정확한 한국어 뜻 작성): "${input.meaning || ''}"
- level: "${levelKo}"
- contextTag: "${input.contextTag || '일상'}"
- userCasualExample (비어 있으면 생성): "${input.casualExample || ''}"
- userTextbookExample (비어 있으면 생성): "${input.textbookExample || ''}"
- userKonglish (비어 있으면 생성): "${input.konglish || ''}"

반드시 아래 키를 모두 포함한 JSON 객체만 반환해 (마크다운 코드블록 없이 순수 JSON):
{
  "ipa": "/.../",
  "meaning": "간결하고 자연스러운 한국어 뜻",
  "konglish": "한국인이 흔히 직역하는 어색한 콩글리시 영어 표현 (짧게)",
  "contextDesc": "미국/영국 원어민이 실제 어떤 상황에서 쓰는지 한국어 1문장",
  "prompts": [
    "구체적 상황 설명과 \\"영작할 한국어 대사\\"가 포함된 영작 미션 문장 1",
    "다른 상황 설명과 \\"영작할 한국어 대사\\"가 포함된 응용 영작 미션 문장 2"
  ],
  "examples": {
    "casual": "실제 미국/영국 유튜브·브이로그·일상 구어체 예문 (반드시 expression 포함)",
    "textbook": "뉴스/CNN/비즈니스/격식체 스타일의 자연스러운 예문 (반드시 expression 포함)",
    "casualAlt": "두 번째 영작 미션에 어울리는 자연스러운 구어체 예문 (반드시 expression 포함)"
  },
  "pronunciation": {
    "hangul": "casual 예문의 연음과 약화를 반영한 한글 발음 표기",
    "tip": "원어민 연음·강세 발음 팁 한국어 1~2문장",
    "visual": [
      {
        "id": "pv-0",
        "en": "casual 예문의 단어 또는 연음 그룹(예: head out) — 전체 예문 단어와 순서 1:1 일치 필수",
        "ko": "세로 정렬할 정확한 한글 발음(예: 헤다웃)",
        "stress": false,
        "role": "stress | weak | link | normal",
        "stressPart": "강세 음절(선택, 예: Chand)",
        "koStressPart": "한글 강세 음절(선택, 예: 챈~)",
        "linkNext": false,
        "pitch": "rise-fall | rise | fall | none",
        "label": "연속 약화·가속 구간이면 '전반부 가속화 (빠르게)' 등, 없으면 ''"
      }
    ]
  },
  "grammarNote": "뉘앙스·문법 활용 포인트 한국어 1~2문장",
  "keywords": ["소문자 원형", "시제/변형 형태들"]
}`;
  }

  function stripCodeFences(text) {
    return String(text || '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
  }

  function sanitizeLooseJson(raw) {
    // Walk char-by-char to:
    // - escape raw newlines/tabs inside strings
    // - normalize smart quotes safely (tracking whether string opened with " or “)
    // - strip // and /* */ comments outside strings
    let out = '';
    let inString = false;
    let openedWithCurly = false;
    let escaped = false;
    const len = raw.length;

    for (let i = 0; i < len; i++) {
      const ch = raw[i];
      const next = i + 1 < len ? raw[i + 1] : '';

      if (inString) {
        if (escaped) {
          out += ch;
          escaped = false;
          continue;
        }
        if (ch === '\\') {
          out += ch;
          escaped = true;
          continue;
        }
        if (ch === '"' && !openedWithCurly) {
          inString = false;
          out += '"';
          continue;
        }
        if (ch === '”' && openedWithCurly) {
          inString = false;
          openedWithCurly = false;
          out += '"';
          continue;
        }
        if (ch === '\n') {
          out += '\\n';
          continue;
        }
        if (ch === '\r') {
          continue;
        }
        if (ch === '\t') {
          out += ' ';
          continue;
        }
        if (ch === '"' && openedWithCurly) {
          out += '\\"';
          continue;
        }
        if (ch === '“' || ch === '”' || ch === '‘' || ch === '’') {
          out += "'";
          continue;
        }
        out += ch;
      } else {
        // Skip line comments outside strings
        if (ch === '/' && next === '/') {
          while (i < len && raw[i] !== '\n') i++;
          continue;
        }
        // Skip block comments outside strings
        if (ch === '/' && next === '*') {
          i += 2;
          while (i + 1 < len && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
          i++;
          continue;
        }
        if (ch === '"') {
          inString = true;
          openedWithCurly = false;
          out += '"';
          continue;
        }
        if (ch === '“') {
          inString = true;
          openedWithCurly = true;
          out += '"';
          continue;
        }
        if (ch === '‘' || ch === '’') {
          out += "'";
          continue;
        }
        out += ch;
      }
    }

    // Remove trailing commas ONLY outside double-quoted strings
    out = out.replace(
      /"(?:\\.|[^"\\])*"|,\s*([}\]])/g,
      (match, closer) => (closer ? closer : match)
    );
    // Quote unquoted object keys ONLY outside double-quoted strings
    out = out.replace(
      /"(?:\\.|[^"\\])*"|([{,]\s*)([a-zA-Z_][a-zA-Z0-9_]*)(\s*:)/g,
      (match, prefix, key, suffix) => (key ? `${prefix}"${key}"${suffix}` : match)
    );
    return out.trim();
  }

  function unwrapArrayFromParsed(parsed) {
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object') {
      if (Array.isArray(parsed.expressions)) return parsed.expressions;
      if (Array.isArray(parsed.items)) return parsed.items;
      if (Array.isArray(parsed.data)) return parsed.data;
      if (parsed.expression) return [parsed];
    }
    return null;
  }

  function extractObjectsFromBrokenArray(text) {
    const startArr = text.indexOf('[');
    const slice = startArr !== -1 ? text.slice(startArr) : text;
    const salvaged = [];

    let inString = false;
    let escaped = false;
    let depth = 0;
    let objStart = -1;

    for (let i = 0; i < slice.length; i++) {
      const ch = slice[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
        continue;
      }

      if (ch === '{') {
        if (depth === 0) objStart = i;
        depth++;
      } else if (ch === '}') {
        if (depth > 0) {
          depth--;
          if (depth === 0 && objStart !== -1) {
            const candidate = slice.slice(objStart, i + 1);
            objStart = -1;
            let parsedObj = null;
            try {
              parsedObj = JSON.parse(candidate);
            } catch {
              try {
                parsedObj = JSON.parse(sanitizeLooseJson(candidate));
              } catch {
                parsedObj = null;
              }
            }
            if (parsedObj && typeof parsedObj === 'object' && parsedObj.expression) {
              salvaged.push(parsedObj);
            }
          }
        }
      }
    }

    return salvaged;
  }

  /**
   * 3-stage resilient JSON array parser:
   *  1) Strip markdown fences and JSON.parse
   *  2) Sanitize trailing commas, smart quotes, raw newlines, unquoted keys and re-parse
   *  3) Extract [...] slice and salvage individual complete {...} items
   */
  function parseLooseJsonArray(text) {
    const cleaned = stripCodeFences(text);
    let firstErrMsg = '';

    // Stage 1: direct parse
    try {
      const direct = JSON.parse(cleaned);
      const arr = unwrapArrayFromParsed(direct);
      if (arr) {
        return { items: arr, recovered: false, recoveryNote: '' };
      }
    } catch (err) {
      firstErrMsg = err.message;
    }

    // Stage 2: sanitized parse (full text + [...] slice)
    const sanitized = sanitizeLooseJson(cleaned);
    const stage2Candidates = [sanitized];
    const firstBracket = sanitized.indexOf('[');
    const lastBracket = sanitized.lastIndexOf(']');
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      stage2Candidates.push(sanitized.slice(firstBracket, lastBracket + 1));
    }

    for (const cand of stage2Candidates) {
      try {
        const parsed = JSON.parse(cand);
        const arr = unwrapArrayFromParsed(parsed);
        if (arr && arr.length > 0) {
          return {
            items: arr,
            recovered: true,
            recoveryNote: '응답 JSON 형식을 자동 보정해 복구했어요.'
          };
        }
      } catch {
        // continue to Stage 3
      }
    }

    // Stage 3: per-object partial salvage from [...] slice
    const salvaged = extractObjectsFromBrokenArray(sanitized);
    if (salvaged.length > 0) {
      return {
        items: salvaged,
        recovered: true,
        recoveryNote: `응답 일부가 잘리거나 깨졌지만 정상 항목 ${salvaged.length}개를 자동 복구했어요.`
      };
    }

    const parseErr = new Error(
      `[JSON 파싱 실패] AI 응답을 JSON 배열로 복구하지 못했습니다. (${firstErrMsg || '형식 오류'})`
    );
    parseErr.errorType = 'json_parse';
    parseErr.rawSnippet = cleaned.slice(0, 900);
    throw parseErr;
  }

  function parseJsonSafe(text) {
    const cleaned = stripCodeFences(text);

    try {
      return JSON.parse(cleaned);
    } catch (firstErr) {
      const sanitized = sanitizeLooseJson(cleaned);
      try {
        return JSON.parse(sanitized);
      } catch {
        // continue
      }

      const firstBrace = sanitized.search(/[\[{]/);
      const lastBrace = Math.max(sanitized.lastIndexOf('}'), sanitized.lastIndexOf(']'));
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        try {
          return JSON.parse(sanitized.slice(firstBrace, lastBrace + 1));
        } catch (secondErr) {
          const parseErr = new Error(
            `[JSON 파싱 실패] AI 응답이 올바른 JSON 형식이 아닙니다. 다시 시도해 주세요. (${secondErr.message})`
          );
          parseErr.errorType = 'json_parse';
          parseErr.rawSnippet = cleaned.slice(0, 900);
          throw parseErr;
        }
      }
      const parseErr = new Error(
        `[JSON 파싱 실패] AI 응답이 올바른 JSON 형식이 아닙니다. 다시 시도해 주세요. (${firstErr.message})`
      );
      parseErr.errorType = 'json_parse';
      parseErr.rawSnippet = cleaned.slice(0, 900);
      throw parseErr;
    }
  }

  async function generateExpressionWithGemini(input, apiKey) {
    const prompt = buildExpressionGeneratorPrompt(input);
    return await callGeminiJson(prompt, apiKey);
  }

  async function generateExpressionWithOpenAI(input, rawApiKey) {
    const apiKey = cleanApiKey(rawApiKey);
    const prompt = buildExpressionGeneratorPrompt(input);
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You are a native US/UK English expressions tutor for Korean learners. Respond strictly with a single valid JSON object matching the requested schema.'
          },
          { role: 'user', content: prompt }
        ]
      })
    });
    if (!res.ok) throw await buildApiHttpError(res, 'OpenAI', { model: 'gpt-4o-mini', apiKey });
    const data = await res.json();
    const text = data.choices?.[0]?.message?.content;
    if (!text) throw new Error('[OpenAI 오류 200: 응답 본문이 비어 있습니다.]');
    return {
      model: 'gpt-4o-mini',
      parsed: parseJsonSafe(text)
    };
  }

  async function generateExpressionData(input, aiConfig, { forceFallback = false } = {}) {
    if (forceFallback) {
      return {
        mode: 'fallback',
        fallbackType: 'manual_fallback',
        provider: 'builtin',
        model: null,
        httpStatus: null,
        errorMessage: null,
        data: buildFallbackExpression(input)
      };
    }

    const validation = validateAiConfig(aiConfig);
    const apiKey = cleanApiKey(aiConfig?.apiKey);

    // Only use fallback template when API key is empty
    if (!apiKey) {
      return {
        mode: 'fallback',
        fallbackType: 'no_key',
        provider: 'builtin',
        model: null,
        httpStatus: null,
        errorMessage: null,
        data: buildFallbackExpression(input)
      };
    }

    const targetProvider =
      validation.provider === 'openai' ? 'openai' : 'gemini';

    // Strict mode: DO NOT swallow API errors into template fallback — throw with HTTP status & body
    if (targetProvider === 'gemini') {
      const { model, parsed } = await generateExpressionWithGemini(input, apiKey);
      return {
        mode: 'gemini',
        fallbackType: null,
        provider: 'gemini',
        model,
        httpStatus: 200,
        errorMessage: null,
        data: mergeGeneratedExpression(input, parsed)
      };
    }

    const { model, parsed } = await generateExpressionWithOpenAI(input, apiKey);
    return {
      mode: 'openai',
      fallbackType: null,
      provider: 'openai',
      model,
      httpStatus: 200,
      errorMessage: null,
      data: mergeGeneratedExpression(input, parsed)
    };
  }

  const MIN_TRANSCRIPT_CHARS = 80;
  const MIN_TRANSCRIPT_WORDS = 15;
  const SHORT_TRANSCRIPT_ERROR =
    '영상 제목이 아닌 전체 영어 대사(스크립트)를 붙여넣어 주세요. (유튜브 영상 설명 > 스크립트 표시)';

  function removeTimestamps(rawText) {
    return String(rawText || '')
      // Strip ASCII control chars except \n, \r, \t
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
      .replace(/\r\n/g, '\n')
      // Remove Korean YouTube chapter labels like "챕터 1:", "챕터 2 -"
      .replace(/(^|\n)\s*챕터\s*\d+\s*[:\-–—]?[^\n]*/g, '\n')
      // Remove Korean YouTube copied timestamps like "0:000초", "1:2383초", "0:12 12초", "1시간 2분 3초"
      .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s*\d*\s*초\b/g, ' ')
      .replace(/\b\d+\s*시간\s*\d+\s*분\s*\d+\s*초\b/g, ' ')
      .replace(/\b\d+\s*분\s*\d+\s*초\b/g, ' ')
      // Remove bracketed/parenthesized timestamps like [0:12], (1:05:33)
      .replace(/[\[(]\s*\d{1,2}:\d{2}(?::\d{2})?\s*[\])]/g, ' ')
      // Remove standalone timestamp lines like "0:12" or "1:04:33"
      .replace(/^\s*\d{1,2}:\d{2}(?::\d{2})?\s*$/gm, ' ')
      // Remove inline timestamps at start of segments or after whitespace like "0:12 Hey guys"
      .replace(/(^|\s)\d{1,2}:\d{2}(?::\d{2})?(?=\s|$)/g, '$1')
      // Remove common non-speech caption tags like [Music], [Applause]
      .replace(/\[(music|applause|laughter|cheering|silence)\]/gi, ' ')
      .replace(/\n+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanTranscriptText(rawText) {
    return removeTimestamps(rawText).slice(0, 14000);
  }

  function analyzeTranscriptLength(rawText) {
    const cleaned = cleanTranscriptText(rawText);
    const words = cleaned ? cleaned.split(/\s+/).filter(Boolean) : [];
    const charCount = cleaned.length;
    const wordCount = words.length;
    const isTooShort = charCount < MIN_TRANSCRIPT_CHARS || wordCount < MIN_TRANSCRIPT_WORDS;
    return {
      cleaned,
      charCount,
      wordCount,
      isTooShort,
      shortErrorMessage: `${SHORT_TRANSCRIPT_ERROR} (현재 ${charCount}자 / ${wordCount}단어 · 최소 ${MIN_TRANSCRIPT_CHARS}자 및 ${MIN_TRANSCRIPT_WORDS}단어 이상 필요)`
    };
  }

  function buildBatchExtractionPrompt({
    text,
    count,
    defaultTag,
    sourceTitle,
    sourceUrl,
    excludeList = []
  }) {
    const safeCount = Math.max(1, Math.min(10, Number(count) || 8));
    const tagHint = String(defaultTag || '유튜브').trim() || '유튜브';
    const metaLine = [
      sourceTitle ? `- 출처 제목: "${sourceTitle}"` : '',
      sourceUrl ? `- 출처 URL: ${sourceUrl}` : '',
      `- 기본 출처/상황 태그: "${tagHint}"`
    ]
      .filter(Boolean)
      .join('\n');
    const excludeLine =
      Array.isArray(excludeList) && excludeList.length
        ? `\n5. 이미 추출된 다음 표현들은 중복이므로 제외하고 새로운 표현만 추출해: ${excludeList.slice(-60).join(', ')}`
        : '';

    return `너는 한국인 학습자를 위한 원어민 영어 표현 데이터베이스 편집자야.
아래 영어 자막/스크립트/기사 본문에서 실제로 등장하는, 원어민이 자주 쓰는 핵심 숙어·구동사·실전 구어체 표현을 최대 ${safeCount}개(본문에 충분하면 ${safeCount}개) 추출해 JSON 배열로만 반환해.

규칙:
1. 반드시 아래 본문에 실제로 등장한 표현만 추출해 (본문에 없는 표현을 지어내지 마).
2. 너무 기초적인 단일 단어(good, very, make 등)보다 학습 가치가 높은 숙어·구동사·실전 콜로케이션·구어체 패턴을 우선 선정해.
3. 각 항목의 "sourceQuote"에는 해당 표현이 실제로 쓰인 본문 문장(1문장 이내, 간결하게)을 옮겨 적어.
4. 각 항목의 "examples.casual"과 "examples.textbook"에는 반드시 해당 expression이 포함되도록 작성해.${excludeLine}
5. 반드시 유효한 표준 JSON 배열([ ... ])만 출력해. 마크다운 코드블록, 주석(//), 제어문자, 후행 쉼표(,)를 절대 넣지 말고, 문자열 값 안의 인용에는 작은따옴표(')를 사용해.

출처 정보:
${metaLine}

배열의 각 원소 스키마:
{
  "expression": "추출한 숙어/구동사/표현 (원형 또는 자연스러운 형태)",
  "ipa": "/.../",
  "meaning": "간결하고 자연스러운 한국어 뜻",
  "level": "beginner" 또는 "intermediate",
  "konglish": "한국인이 직역하기 쉬운 어색한 콩글리시 표현 (짧게)",
  "contextTag": "${tagHint}",
  "contextDesc": "원어민이 이 표현을 어떤 상황에서 쓰는지 한국어 1문장",
  "sourceQuote": "본문에서 이 표현이 실제 사용된 원문 발화/문장",
  "prompts": [
    "구체적 상황 설명과 \\"영작할 한국어 대사\\"가 포함된 영작 미션 1",
    "다른 상황 설명과 \\"영작할 한국어 대사\\"가 포함된 응용 영작 미션 2"
  ],
  "examples": {
    "casual": "자연스러운 미국/영국 구어체 예문 (expression 포함)",
    "textbook": "뉴스/교재/격식체 예문 (expression 포함)",
    "casualAlt": "응용 영작 미션에 맞는 구어체 예문 (expression 포함)"
  },
  "pronunciation": {
    "hangul": "casual 예문의 연음을 반영한 한글 발음 표기",
    "tip": "원어민 연음·강세 발음 팁 한국어 1~2문장",
    "visual": [
      { "id": "pv-0", "en": "단어 또는 연음그룹", "ko": "한글", "stress": false, "role": "stress|weak|link|normal", "stressPart": "", "koStressPart": "", "linkNext": false, "pitch": "rise-fall|none", "label": "" }
    ]
  },
  "grammarNote": "뉘앙스·문법 활용 포인트 한국어 1~2문장",
  "keywords": ["소문자 원형", "시제/변형 형태들"]
}

분석할 영어 본문:
"""
${text}
"""`;
  }

  function normalizeExtractedBatchItems(rawList, { defaultTag, sourceUrl }) {
    const arr = Array.isArray(rawList)
      ? rawList
      : rawList && Array.isArray(rawList.expressions)
      ? rawList.expressions
      : rawList && Array.isArray(rawList.items)
      ? rawList.items
      : [];

    const seen = new Set();
    const cleanUrl = String(sourceUrl || '').trim();
    const tagFallback = String(defaultTag || '유튜브').trim() || '유튜브';
    const result = [];

    arr.forEach((raw) => {
      if (!raw || typeof raw !== 'object') return;
      const expression = String(raw.expression || '').trim();
      if (!expression) return;
      const key = expression.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);

      const level = raw.level === 'beginner' ? 'beginner' : 'intermediate';
      const contextTag = String(raw.contextTag || tagFallback).trim() || tagFallback;
      const merged = mergeGeneratedExpression(
        {
          expression,
          meaning: '',
          level,
          contextTag,
          casualExample: '',
          textbookExample: '',
          konglish: ''
        },
        raw
      );

      result.push({
        ...merged,
        sourceUrl: cleanUrl,
        sourceQuote: String(raw.sourceQuote || raw.quote || '').trim()
      });
    });

    return result;
  }

  async function extractExpressionsWithOpenAI(promptText, rawApiKey) {
    const apiKey = cleanApiKey(rawApiKey);
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You are a native US/UK English expressions extractor for Korean learners. Return a JSON object with key "expressions" containing an array of expression objects matching the exact requested schema.'
          },
          { role: 'user', content: promptText }
        ]
      })
    });
    if (!res.ok) throw await buildApiHttpError(res, 'OpenAI', { model: 'gpt-4o-mini', apiKey });
    const data = await res.json();
    const text = data.choices?.[0]?.message?.content;
    if (!text) throw new Error('[OpenAI 오류 200: 응답 본문이 비어 있습니다.]');
    const loose = parseLooseJsonArray(text);
    return {
      model: 'gpt-4o-mini',
      parsed: loose.items,
      recovered: loose.recovered,
      recoveryNote: loose.recoveryNote
    };
  }

  function splitTranscriptIntoChunks(text, maxChunkChars = 2800) {
    const cleaned = String(text || '').trim();
    if (!cleaned) return [];
    if (cleaned.length <= maxChunkChars) return [cleaned];

    const chunks = [];
    let cursor = 0;
    while (cursor < cleaned.length) {
      if (cursor + maxChunkChars >= cleaned.length) {
        chunks.push(cleaned.slice(cursor).trim());
        break;
      }
      let cut = cleaned.lastIndexOf('\n', cursor + maxChunkChars);
      if (cut <= cursor + Math.floor(maxChunkChars * 0.5)) {
        cut = cleaned.lastIndexOf('. ', cursor + maxChunkChars);
        if (cut > cursor) cut += 1;
      }
      if (cut <= cursor + Math.floor(maxChunkChars * 0.5)) {
        cut = cleaned.lastIndexOf(' ', cursor + maxChunkChars);
      }
      if (cut <= cursor) {
        cut = cursor + maxChunkChars;
      }
      const part = cleaned.slice(cursor, cut).trim();
      if (part) chunks.push(part);
      cursor = cut;
    }
    return chunks.filter(Boolean);
  }

  /**
   * Extract multiple native idioms/phrasal verbs from transcript or web text using the user's AI key.
   * Supports unlimited ('all') or large counts (>10) via sequential 10-item chunk calls.
   * Never silently invents fake expressions when API key is missing or fails.
   */
  async function extractExpressionsFromText(
    { text, count = 'all', defaultTag = '유튜브', sourceTitle = '', sourceUrl = '', onProgress = null },
    aiConfig
  ) {
    const lengthInfo = analyzeTranscriptLength(text);
    if (lengthInfo.isTooShort) {
      const shortErr = new Error(lengthInfo.shortErrorMessage);
      shortErr.errorType = 'too_short';
      throw shortErr;
    }

    const apiKey = cleanApiKey(aiConfig?.apiKey);
    if (!apiKey) {
      const keyErr = new Error(
        '링크/스크립트 일괄 추출을 사용하려면 ⚙️ 설정에서 Gemini 또는 OpenAI API 키를 먼저 입력해 주세요.'
      );
      keyErr.errorType = 'missing_key';
      throw keyErr;
    }

    const validation = validateAiConfig(aiConfig);
    const targetProvider = validation.provider === 'openai' ? 'openai' : 'gemini';
    const isUnlimited = count === 'all' || Number(count) === 0;
    const targetTotal = isUnlimited ? Infinity : Math.max(1, Number(count) || 10);

    const textChunks = splitTranscriptIntoChunks(lengthInfo.cleaned, 2800);
    const collected = [];
    const seen = new Set();
    let lastModel = '';
    let anyRecovered = false;
    const recoveryNotes = [];

    const runSingleChunkCall = async (chunkText, chunkCount, excludeList) => {
      const prompt = buildBatchExtractionPrompt({
        text: chunkText,
        count: chunkCount,
        defaultTag,
        sourceTitle,
        sourceUrl,
        excludeList
      });

      const aiRes =
        targetProvider === 'gemini'
          ? await callGeminiJson(prompt, apiKey, {
              responseSchema: BATCH_EXPRESSION_RESPONSE_SCHEMA,
              parseMode: 'loose_array',
              maxOutputTokens: 8192
            })
          : await extractExpressionsWithOpenAI(prompt, apiKey);

      if (aiRes.model) lastModel = aiRes.model;
      if (aiRes.recovered) {
        anyRecovered = true;
        if (aiRes.recoveryNote) recoveryNotes.push(aiRes.recoveryNote);
      }

      const items = normalizeExtractedBatchItems(aiRes.parsed, { defaultTag, sourceUrl });
      let addedCount = 0;
      for (const item of items) {
        const key = String(item.expression || '').trim().toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        collected.push(item);
        addedCount++;
        if (collected.length >= targetTotal) break;
      }
      return addedCount;
    };

    if (textChunks.length > 1) {
      // Long transcript: process each text chunk sequentially (up to 10 items per chunk)
      for (let i = 0; i < textChunks.length; i++) {
        if (collected.length >= targetTotal) break;
        const remaining = isUnlimited ? 10 : Math.min(10, targetTotal - collected.length);
        if (typeof onProgress === 'function') {
          onProgress({
            currentChunk: i + 1,
            totalChunks: textChunks.length,
            collectedCount: collected.length
          });
        }
        await runSingleChunkCall(
          textChunks[i],
          remaining,
          collected.map((x) => x.expression)
        );
      }
    } else {
      // Single chunk: if user asked for > 10 or 'all', iterate in rounds of 10 with excludeList
      const maxRounds = isUnlimited ? 5 : Math.ceil(targetTotal / 10);
      for (let round = 0; round < maxRounds; round++) {
        if (collected.length >= targetTotal) break;
        const remaining = isUnlimited ? 10 : Math.min(10, targetTotal - collected.length);
        if (typeof onProgress === 'function') {
          onProgress({
            currentChunk: round + 1,
            totalChunks: maxRounds,
            collectedCount: collected.length
          });
        }
        const added = await runSingleChunkCall(
          textChunks[0],
          remaining,
          collected.map((x) => x.expression)
        );
        if (added === 0) break;
      }
    }

    if (!collected.length) {
      const emptyErr = new Error(
        `[Gemini 응답 오류 · 추출 결과 없음] ${targetProvider === 'gemini' ? 'Gemini' : 'OpenAI'}${lastModel ? ` (${lastModel})` : ''} 호출은 성공했으나 빈 배열([])이 반환되었습니다. 영어 대사/본문인지 확인하거나 더 긴 구간을 붙여넣어 주세요.`
      );
      emptyErr.errorType = 'empty_result';
      emptyErr.model = lastModel;
      throw emptyErr;
    }

    return {
      mode: targetProvider,
      model: lastModel,
      recovered: anyRecovered,
      recoveryNote: recoveryNotes[0] || '',
      isTitleEstimated: false,
      items: collected
    };
  }

  function buildTitleEstimationPrompt({ title, author, count, defaultTag, sourceUrl }) {
    const safeCount = Math.max(1, Math.min(12, Number(count) || 5));
    const tagHint = String(defaultTag || '유튜브').trim() || '유튜브';
    return `너는 한국인 학습자를 위한 원어민 영어 표현 데이터베이스 편집자야.
유튜브 영상의 자막을 직접 가져오지 못해 **영상 제목과 채널 정보**를 바탕으로 이 장면/주제에서 원어민이 실제로 자주 쓸 법한 핵심 숙어·구동사·실전 구어체 표현을 ${safeCount}개 추정 제안해 줘.

영상 메타데이터:
- 영상 제목: "${title}"
- 채널/출처: "${author || 'YouTube'}"
- 출처 URL: "${sourceUrl || ''}"
- 기본 출처/상황 태그: "${tagHint}"

규칙:
1. 제목과 채널 성격(시트콤, 뉴스, 브이로그, 인터뷰 등)에 딱 어울리는 실전 원어민 숙어·구동사 ${safeCount}개를 선정해.
2. 자막에서 직접 인용한 것이 아니므로 "sourceQuote"는 빈 문자열("")로 비워 둬.
3. 각 항목의 "examples.casual"과 "examples.textbook"에는 반드시 해당 expression이 포함되도록 작성해.
4. 마크다운 코드블록 없이 순수 JSON 배열만 반환해.

배열의 각 원소 스키마:
{
  "expression": "추정 추천 숙어/구동사/표현",
  "ipa": "/.../",
  "meaning": "간결하고 자연스러운 한국어 뜻",
  "level": "beginner" 또는 "intermediate",
  "konglish": "한국인이 직역하기 쉬운 어색한 콩글리시 표현 (짧게)",
  "contextTag": "${tagHint}",
  "contextDesc": "이 영상 주제/상황에서 원어민이 어떻게 쓰는지 한국어 1문장",
  "sourceQuote": "",
  "prompts": [
    "구체적 상황 설명과 \\"영작할 한국어 대사\\"가 포함된 영작 미션 1",
    "다른 상황 설명과 \\"영작할 한국어 대사\\"가 포함된 응용 영작 미션 2"
  ],
  "examples": {
    "casual": "자연스러운 미국/영국 구어체 예문 (expression 포함)",
    "textbook": "뉴스/교재/격식체 예문 (expression 포함)",
    "casualAlt": "응용 영작 미션에 맞는 구어체 예문 (expression 포함)"
  },
  "pronunciation": {
    "hangul": "casual 예문의 연음을 반영한 한글 발음 표기",
    "tip": "원어민 연음·강세 발음 팁 한국어 1~2문장",
    "visual": [
      { "id": "pv-0", "en": "단어 또는 연음그룹", "ko": "한글", "stress": false, "role": "stress|weak|link|normal", "stressPart": "", "koStressPart": "", "linkNext": false, "pitch": "rise-fall|none", "label": "" }
    ]
  },
  "grammarNote": "뉘앙스·문법 활용 포인트 한국어 1~2문장",
  "keywords": ["소문자 원형", "시제/변형 형태들"]
}`;
  }

  /**
   * Explicit 2nd-step fallback: estimate relevant native expressions from YouTube title/author
   * only when the user opts into Title-Based Estimation Mode.
   */
  async function extractExpressionsFromTitle(
    { title, author = '', count = 5, defaultTag = '유튜브', sourceUrl = '' },
    aiConfig
  ) {
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) {
      throw new Error('영상 제목 정보가 없어 제목 기반 추정을 실행할 수 없습니다.');
    }

    const apiKey = cleanApiKey(aiConfig?.apiKey);
    if (!apiKey) {
      throw new Error(
        '제목 기반 추정을 사용하려면 ⚙️ 설정에서 Gemini 또는 OpenAI API 키를 먼저 입력해 주세요.'
      );
    }

    const validation = validateAiConfig(aiConfig);
    const targetProvider = validation.provider === 'openai' ? 'openai' : 'gemini';
    const prompt = buildTitleEstimationPrompt({
      title: cleanTitle,
      author,
      count,
      defaultTag,
      sourceUrl
    });

    const aiRes =
      targetProvider === 'gemini'
        ? await callGeminiJson(prompt, apiKey, {
            responseSchema: BATCH_EXPRESSION_RESPONSE_SCHEMA,
            parseMode: 'loose_array',
            maxOutputTokens: 8192
          })
        : await extractExpressionsWithOpenAI(prompt, apiKey);

    const items = normalizeExtractedBatchItems(aiRes.parsed, { defaultTag, sourceUrl }).map((item) => ({
      ...item,
      sourceQuote: '',
      isTitleEstimated: true
    }));

    if (!items.length) {
      const emptyErr = new Error(
        `[Gemini 응답 오류 · 추출 결과 없음] 제목("${cleanTitle}") 기반으로 표현 목록을 생성하지 못했습니다.`
      );
      emptyErr.errorType = 'empty_result';
      emptyErr.model = aiRes.model;
      throw emptyErr;
    }

    return {
      mode: targetProvider,
      model: aiRes.model,
      recovered: Boolean(aiRes.recovered),
      recoveryNote: aiRes.recoveryNote || '',
      isTitleEstimated: true,
      items
    };
  }

  /**
   * Auto-fill missing fields (meaning, casual/textbook examples, pronunciation, prompts)
   * for Excel/CSV-imported rows in chunks of 8 using the active AI provider.
   */
  async function fillMissingExpressionsWithAi(rows, aiConfig, onProgress = null) {
    const apiKey = cleanApiKey(aiConfig?.apiKey);
    if (!apiKey) {
      const keyErr = new Error(
        '빈 칸 AI 자동 채우기를 사용하려면 ⚙️ 설정에서 Gemini 또는 OpenAI API 키를 먼저 입력해 주세요.'
      );
      keyErr.errorType = 'missing_key';
      throw keyErr;
    }

    const validation = validateAiConfig(aiConfig);
    const targetProvider = validation.provider === 'openai' ? 'openai' : 'gemini';
    const list = Array.isArray(rows) ? rows : [];
    const targetIndices = [];

    list.forEach((row, idx) => {
      if (!row || !String(row.expression || '').trim()) return;
      const missingMeaning = !String(row.meaning || '').trim();
      const missingCasual = !String((row.examples && row.examples.casual) || '').trim();
      if (missingMeaning || missingCasual) {
        targetIndices.push(idx);
      }
    });

    if (!targetIndices.length) {
      return { filledCount: 0, model: '', mode: targetProvider, items: list };
    }

    const CHUNK_SIZE = 8;
    const totalChunks = Math.ceil(targetIndices.length / CHUNK_SIZE);
    let filledCount = 0;
    let lastModel = '';

    for (let c = 0; c < totalChunks; c++) {
      const chunkIndices = targetIndices.slice(c * CHUNK_SIZE, (c + 1) * CHUNK_SIZE);
      const chunkInputs = chunkIndices.map((idx) => {
        const r = list[idx];
        return {
          expression: r.expression,
          meaning: String(r.meaning || '').trim(),
          level: r.level === 'beginner' ? 'beginner' : 'intermediate',
          contextTag: String(r.contextTag || '일상').trim() || '일상',
          casualExample: String((r.examples && r.examples.casual) || '').trim(),
          textbookExample: String((r.examples && r.examples.textbook) || '').trim(),
          konglish: String(r.konglish || '').trim()
        };
      });

      if (typeof onProgress === 'function') {
        onProgress({
          currentChunk: c + 1,
          totalChunks,
          filledCount,
          totalTargets: targetIndices.length
        });
      }

      const prompt = `너는 한국인 학습자를 위한 원어민 영어 표현 데이터베이스 편집자야.
아래 입력 목록의 각 영어 표현에 대해 비어 있는 학습 데이터(뜻, 예문, 콩글리시, 영작 미션, 원어민 연음/한글발음, 문법 노트)를 채워 JSON 배열로만 반환해.
이미 입력값에 meaning이나 casualExample 등이 채워져 있다면 그 의미를 존중하고 비어 있는 항목을 보완해.
반드시 유효한 표준 JSON 배열([ ... ])만 출력해 (마크다운 코드블록 금지).

입력 목록:
${JSON.stringify(chunkInputs)}

배열 각 원소 스키마:
{
  "expression": "입력과 동일한 표현",
  "ipa": "/.../",
  "meaning": "자연스러운 한국어 뜻",
  "level": "beginner" 또는 "intermediate",
  "konglish": "직역 콩글리시 표현 (짧게)",
  "contextTag": "상황 태그",
  "contextDesc": "원어민 사용 맥락 한국어 1문장",
  "prompts": ["영작 미션 1", "응용 영작 미션 2"],
  "examples": {
    "casual": "자연스러운 구어체 예문 (expression 포함)",
    "textbook": "뉴스/교재 스타일 예문 (expression 포함)",
    "casualAlt": "응용 구어체 예문 (expression 포함)"
  },
  "pronunciation": {
    "hangul": "casual 예문의 연음을 반영한 한글 발음",
    "tip": "연음·강세 발음 팁 한국어 1~2문장",
    "visual": [
      { "id": "pv-0", "en": "단어 또는 연음그룹", "ko": "한글", "stress": false, "role": "stress|weak|link|normal", "stressPart": "", "koStressPart": "", "linkNext": false, "pitch": "rise-fall|none", "label": "" }
    ]
  },
  "grammarNote": "문법·뉘앙스 포인트 한국어 1~2문장",
  "keywords": ["소문자 원형", "변형 형태들"]
}`;

      const aiRes =
        targetProvider === 'gemini'
          ? await callGeminiJson(prompt, apiKey, {
              responseSchema: BATCH_EXPRESSION_RESPONSE_SCHEMA,
              parseMode: 'loose_array',
              maxOutputTokens: 8192
            })
          : await extractExpressionsWithOpenAI(prompt, apiKey);

      if (aiRes.model) lastModel = aiRes.model;
      const generatedArr = Array.isArray(aiRes.parsed)
        ? aiRes.parsed
        : aiRes.parsed && Array.isArray(aiRes.parsed.expressions)
        ? aiRes.parsed.expressions
        : [];

      const byExpr = new Map();
      generatedArr.forEach((g) => {
        if (g && g.expression) {
          byExpr.set(String(g.expression).trim().toLowerCase(), g);
        }
      });

      chunkIndices.forEach((rowIdx, pos) => {
        const orig = list[rowIdx];
        const inp = chunkInputs[pos];
        const g = byExpr.get(inp.expression.toLowerCase()) || generatedArr[pos] || null;
        if (!g) return;
        const merged = mergeGeneratedExpression(inp, g);
        list[rowIdx] = {
          ...orig,
          ...merged,
          sourceUrl: orig.sourceUrl || '',
          sourceQuote: orig.sourceQuote || '',
          _needsAiFill: false
        };
        filledCount++;
      });
    }

    return {
      filledCount,
      model: lastModel,
      mode: targetProvider,
      items: list
    };
  }

  window.VloglishEvaluator = {
    evaluateQuiz,
    generateExpressionData,
    extractExpressionsFromText,
    extractExpressionsFromTitle,
    fillMissingExpressionsWithAi,
    buildFallbackExpression,
    buildVisualPronunciation,
    sanitizePronVisual,
    parseLooseJsonArray,
    removeTimestamps,
    cleanTranscriptText,
    analyzeTranscriptLength,
    resolveAiProvider,
    validateAiConfig,
    cleanApiKey,
    resolveGeminiModel,
    clearGeminiModelCache
  };
})();
