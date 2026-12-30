/**
 * LocalStorage + Google Apps Script Web App sync manager for progress, streak, bookmarks, and settings.
 */
(function () {
  const STORAGE_KEY = 'vloglish_daily_state_v1';
  const PROFILES_KEY = 'vloglish_user_profiles_v1';
  const ACTIVE_USER_KEY = 'vloglish_active_user_v1';
  const GS_WEBAPP_URL_KEY = 'vloglish_gs_webapp_url_v1';
  const LAST_SYNC_KEY = 'vloglish_last_sync_at_v1';
  const SHARED_EXPRESSIONS_KEY = 'vloglish_shared_expressions_v1';
  const SHARED_MOVIE_LINES_KEY = 'vloglish_shared_movie_lines_v1';

  const DEFAULT_GS_WEBAPP_URL =
    'https://script.google.com/macros/s/AKfycbz2h40qpObIhSmv2ERkTMGV86d56YxMUUv8HsxIpFWw3ewUf6BC00imRGaslNCbnYfC/exec';
  const DEFAULT_USER_ID = 'default';

  let syncDebounceTimer = null;

  function getTodayStr() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function getYesterdayStr() {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function defaultState() {
    return {
      updatedAt: 0,
      streak: { count: 0, lastDate: null },
      completedIds: [],
      shadowCompletedIds: [],
      bookmarks: [],
      weakIds: [],
      history: [],
      aiConfig: { provider: 'builtin', apiKey: '' },
      ttsConfig: {
        provider: 'browser',
        voicePreset: 'browser-auto',
        apiKey: '',
        elevenLabsVoiceId: ''
      }
    };
  }

  function parseUpdatedAt(val) {
    if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!trimmed) return 0;
      const asNum = Number(trimmed);
      if (Number.isFinite(asNum)) return asNum;
      const parsed = Date.parse(trimmed);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  }

  function mergeWithDefault(raw, preserveLocalApiKey = '', preserveLocalTtsKey = '') {
    const base = defaultState();
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      ...base,
      ...src,
      updatedAt: parseUpdatedAt(src.updatedAt),
      streak: { ...base.streak, ...(src.streak || {}) },
      completedIds: Array.isArray(src.completedIds) ? src.completedIds : [],
      shadowCompletedIds: Array.isArray(src.shadowCompletedIds)
        ? src.shadowCompletedIds
        : [],
      bookmarks: Array.isArray(src.bookmarks) ? src.bookmarks : [],
      weakIds: Array.isArray(src.weakIds) ? src.weakIds : [],
      history: Array.isArray(src.history) ? src.history : [],
      aiConfig: {
        ...base.aiConfig,
        ...(src.aiConfig || {}),
        apiKey:
          (src.aiConfig && src.aiConfig.apiKey) || preserveLocalApiKey || ''
      },
      ttsConfig: {
        ...base.ttsConfig,
        ...(src.ttsConfig || {}),
        apiKey:
          (src.ttsConfig && src.ttsConfig.apiKey) || preserveLocalTtsKey || ''
      }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      return mergeWithDefault(JSON.parse(raw));
    } catch {
      return defaultState();
    }
  }

  function loadProfiles() {
    try {
      const raw = localStorage.getItem(PROFILES_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function getActiveUser() {
    try {
      return localStorage.getItem(ACTIVE_USER_KEY) || '';
    } catch {
      return '';
    }
  }

  function getEffectiveUserId(overrideName) {
    const trimmed = String(overrideName || '').trim();
    if (trimmed) return trimmed;
    return getActiveUser() || DEFAULT_USER_ID;
  }

  function getSavedUserNames() {
    return Object.keys(loadProfiles());
  }

  function normalizeWebAppUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
  }

  function getWebAppUrl() {
    try {
      const stored = normalizeWebAppUrl(localStorage.getItem(GS_WEBAPP_URL_KEY));
      return stored || DEFAULT_GS_WEBAPP_URL;
    } catch {
      return DEFAULT_GS_WEBAPP_URL;
    }
  }

  function setWebAppUrl(url) {
    const clean = normalizeWebAppUrl(url);
    try {
      if (clean && clean !== DEFAULT_GS_WEBAPP_URL) {
        localStorage.setItem(GS_WEBAPP_URL_KEY, clean);
      } else {
        localStorage.removeItem(GS_WEBAPP_URL_KEY);
      }
    } catch (e) {
      console.warn('Failed to save web app URL:', e);
    }
    return getWebAppUrl();
  }

  function getLastSyncAt() {
    try {
      const val = Number(localStorage.getItem(LAST_SYNC_KEY));
      return Number.isFinite(val) && val > 0 ? val : 0;
    } catch {
      return 0;
    }
  }

  function setLastSyncAt(ts = Date.now()) {
    try {
      localStorage.setItem(LAST_SYNC_KEY, String(ts));
    } catch {
      // ignore
    }
    return ts;
  }

  function sanitizeForRemote(userId, state) {
    return {
      userId,
      updatedAt: parseUpdatedAt(state.updatedAt) || Date.now(),
      streak: state.streak || { count: 0, lastDate: null },
      completedIds: Array.isArray(state.completedIds) ? state.completedIds : [],
      shadowCompletedIds: Array.isArray(state.shadowCompletedIds)
        ? state.shadowCompletedIds
        : [],
      bookmarks: Array.isArray(state.bookmarks) ? state.bookmarks : [],
      weakIds: Array.isArray(state.weakIds) ? state.weakIds : [],
      history: Array.isArray(state.history) ? state.history : [],
      aiConfig: {
        provider: (state.aiConfig && state.aiConfig.provider) || 'builtin',
        apiKey: ''
      },
      ttsConfig: {
        provider: (state.ttsConfig && state.ttsConfig.provider) || 'browser',
        voicePreset: (state.ttsConfig && state.ttsConfig.voicePreset) || 'browser-auto',
        apiKey: '',
        elevenLabsVoiceId:
          (state.ttsConfig && state.ttsConfig.elevenLabsVoiceId) || ''
      }
    };
  }

  function extractRemoteState(json) {
    if (!json || typeof json !== 'object') return null;
    if (json.ok === false || json.error) return null;
    const candidate = json.data || json.state || json.record || json.result || json;
    if (!candidate || typeof candidate !== 'object') return null;

    let resolved = candidate;
    if (typeof candidate.payloadJson === 'string' && candidate.payloadJson.trim()) {
      try {
        const parsed = JSON.parse(candidate.payloadJson);
        if (parsed && typeof parsed === 'object') {
          resolved = {
            ...parsed,
            updatedAt:
              parseUpdatedAt(parsed.updatedAt) || parseUpdatedAt(candidate.updatedAt) || 0
          };
        }
      } catch {
        return null;
      }
    } else if (candidate.payloadJson && typeof candidate.payloadJson === 'object') {
      resolved = {
        ...candidate.payloadJson,
        updatedAt:
          parseUpdatedAt(candidate.payloadJson.updatedAt) ||
          parseUpdatedAt(candidate.updatedAt) ||
          0
      };
    } else {
      resolved = {
        ...candidate,
        updatedAt: parseUpdatedAt(candidate.updatedAt)
      };
    }

    const hasKnownField =
      'completedIds' in resolved ||
      'bookmarks' in resolved ||
      'streak' in resolved ||
      'history' in resolved ||
      'updatedAt' in resolved;
    return hasKnownField ? resolved : null;
  }

  /**
   * POST state to Google Apps Script using no-cors + text/plain to avoid CORS/302 errors.
   */
  async function pushStateToRemote(userId, state) {
    const url = getWebAppUrl();
    if (!url) return { ok: false, reason: 'no_url' };

    const safeUserId = getEffectiveUserId(userId);
    const payload = sanitizeForRemote(safeUserId, state);
    payload.completedIds = Array.isArray(payload.completedIds) ? payload.completedIds : [];
    payload.bookmarks = Array.isArray(payload.bookmarks) ? payload.bookmarks : [];
    payload.history = Array.isArray(payload.history) ? payload.history : [];

    const body = JSON.stringify({
      userId: safeUserId,
      updatedAt: payload.updatedAt,
      payloadJson: JSON.stringify(payload),
      payload
    });

    await fetch(url, {
      method: 'POST',
      mode: 'no-cors',
      redirect: 'follow',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body
    });

    setLastSyncAt(Date.now());
    return { ok: true, userId: safeUserId };
  }

  async function pullStateFromRemote(userId) {
    const url = getWebAppUrl();
    if (!url) return null;

    const safeUserId = getEffectiveUserId(userId);
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetch(
      `${url}${sep}userId=${encodeURIComponent(safeUserId)}&_t=${Date.now()}`,
      {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store'
      }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (!text) return null;
    try {
      const json = JSON.parse(text);
      return extractRemoteState(json);
    } catch {
      return null;
    }
  }

  function scheduleRemoteSync(userId, state) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = setTimeout(() => {
      pushStateToRemote(userId, state).catch(() => {});
    }, 800);
  }

  function saveState(state, { skipRemote = false } = {}) {
    const stamped = mergeWithDefault({
      ...state,
      updatedAt: Date.now()
    });
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stamped));
      const activeUser = getActiveUser();
      if (activeUser) {
        const profiles = loadProfiles();
        profiles[activeUser] = stamped;
        localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
      }
    } catch (e) {
      console.warn('Failed to save state:', e);
    }
    if (!skipRemote) {
      scheduleRemoteSync(getEffectiveUserId(), stamped);
    }
    return stamped;
  }

  function getEffectiveStreak(state) {
    const today = getTodayStr();
    const yesterday = getYesterdayStr();
    if (!state.streak.lastDate) return 0;
    if (state.streak.lastDate === today || state.streak.lastDate === yesterday) {
      return state.streak.count;
    }
    return 0;
  }

  function recordStudySession(exprIds, scoreAvg, level) {
    const state = loadState();
    const today = getTodayStr();
    const yesterday = getYesterdayStr();

    if (state.streak.lastDate === today) {
      // Already studied today
    } else if (state.streak.lastDate === yesterday) {
      state.streak.count += 1;
      state.streak.lastDate = today;
    } else {
      state.streak.count = 1;
      state.streak.lastDate = today;
    }

    const completedSet = new Set(state.completedIds);
    exprIds.forEach((id) => completedSet.add(id));
    state.completedIds = Array.from(completedSet);

    state.history.unshift({
      date: today,
      level,
      scoreAvg,
      expressions: exprIds
    });
    state.history = state.history.slice(0, 30);

    return saveState(state);
  }

  /**
   * Record or toggle completion of a movie-dialogue shadowing line.
   * Only the completion ID (and streak) is synced; audio recordings stay in memory only.
   */
  function recordShadowingCompletion(lineId, completed = true) {
    const id = String(lineId || '').trim();
    if (!id) return loadState();
    const state = loadState();
    const set = new Set(Array.isArray(state.shadowCompletedIds) ? state.shadowCompletedIds : []);
    if (completed) {
      set.add(id);
      const today = getTodayStr();
      const yesterday = getYesterdayStr();
      if (state.streak.lastDate === today) {
        // Already studied today
      } else if (state.streak.lastDate === yesterday) {
        state.streak.count += 1;
        state.streak.lastDate = today;
      } else {
        state.streak.count = 1;
        state.streak.lastDate = today;
      }
    } else {
      set.delete(id);
    }
    state.shadowCompletedIds = Array.from(set);
    return saveState(state);
  }

  /**
   * Record a bookmark review session (blank / dictation), updating weakIds and history
   * without disturbing completedIds or daily streak rules unless needed.
   */
  function recordReviewSession({ mode = 'review', reviewedIds = [], wrongIds = [], scoreAvg = 0 } = {}) {
    const state = loadState();
    const wrongSet = new Set(Array.isArray(wrongIds) ? wrongIds : []);
    const weakSet = new Set(Array.isArray(state.weakIds) ? state.weakIds : []);

    (Array.isArray(reviewedIds) ? reviewedIds : []).forEach((id) => {
      if (wrongSet.has(id)) {
        weakSet.add(id);
      } else {
        weakSet.delete(id);
      }
    });

    state.weakIds = Array.from(weakSet);
    state.history.unshift({
      date: getTodayStr(),
      level: `review-${mode}`,
      scoreAvg: Math.round(scoreAvg || 0),
      expressions: Array.isArray(reviewedIds) ? reviewedIds : []
    });
    state.history = state.history.slice(0, 30);

    return saveState(state);
  }

  /**
   * Record or toggle completion of a movie-dialogue shadowing line.
   * Only the completion ID (and streak) is synced; audio recordings stay in memory only.
   */
  function recordShadowingCompletion(lineId, completed = true) {
    const id = String(lineId || '').trim();
    if (!id) return loadState();
    const state = loadState();
    const set = new Set(Array.isArray(state.shadowCompletedIds) ? state.shadowCompletedIds : []);
    if (completed) {
      set.add(id);
      const today = getTodayStr();
      const yesterday = getYesterdayStr();
      if (state.streak.lastDate === today) {
        // Already studied today
      } else if (state.streak.lastDate === yesterday) {
        state.streak.count += 1;
        state.streak.lastDate = today;
      } else {
        state.streak.count = 1;
        state.streak.lastDate = today;
      }
    } else {
      set.delete(id);
    }
    state.shadowCompletedIds = Array.from(set);
    return saveState(state);
  }

  function toggleBookmark(id, forceValue) {
    const state = loadState();
    const idx = state.bookmarks.indexOf(id);
    if (typeof forceValue === 'boolean') {
      if (forceValue && idx === -1) state.bookmarks.push(id);
      if (!forceValue && idx !== -1) state.bookmarks.splice(idx, 1);
    } else {
      if (idx === -1) state.bookmarks.push(id);
      else state.bookmarks.splice(idx, 1);
    }
    const saved = saveState(state);
    return saved.bookmarks.includes(id);
  }

  function saveAiConfig(provider, apiKey) {
    const state = loadState();
    const cleanedKey = String(apiKey || '')
      .replace(/[\r\n]+/g, '')
      .trim();
    state.aiConfig = { provider, apiKey: cleanedKey };
    const saved = saveState(state);
    return saved.aiConfig;
  }

  function saveTtsConfig({ provider, voicePreset, apiKey, elevenLabsVoiceId } = {}) {
    const state = loadState();
    const prev = state.ttsConfig || {};
    const cleanedKey =
      apiKey !== undefined
        ? String(apiKey || '').replace(/[\r\n]+/g, '').trim()
        : prev.apiKey || '';
    state.ttsConfig = {
      provider: provider || prev.provider || 'browser',
      voicePreset: voicePreset || prev.voicePreset || 'browser-auto',
      apiKey: cleanedKey,
      elevenLabsVoiceId:
        elevenLabsVoiceId !== undefined
          ? String(elevenLabsVoiceId || '').trim()
          : prev.elevenLabsVoiceId || ''
    };
    const saved = saveState(state);
    return saved.ttsConfig;
  }

  /**
   * Startup or manual sync: compare updatedAt between local and remote.
   */
  async function syncWithRemote({ userId = null, forcePush = false } = {}) {
    const targetUser = getEffectiveUserId(userId);
    const local = loadState();

    try {
      const remoteRaw = await pullStateFromRemote(targetUser);
      if (remoteRaw) {
        const remote = mergeWithDefault(
          remoteRaw,
          local.aiConfig && local.aiConfig.apiKey,
          local.ttsConfig && local.ttsConfig.apiKey
        );
        if (!forcePush && remote.updatedAt > (local.updatedAt || 0)) {
          const profiles = loadProfiles();
          if (targetUser !== DEFAULT_USER_ID || getActiveUser()) {
            profiles[targetUser] = remote;
            localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
          }
          localStorage.setItem(STORAGE_KEY, JSON.stringify(remote));
          setLastSyncAt(Date.now());
          return { action: 'pulled', userId: targetUser, state: remote };
        }
      }

      if (local.updatedAt > 0 || forcePush) {
        await pushStateToRemote(targetUser, local);
        return { action: 'pushed', userId: targetUser, state: local };
      }

      setLastSyncAt(Date.now());
      return { action: 'noop', userId: targetUser, state: local };
    } catch (err) {
      return { action: 'error', userId: targetUser, error: err.message };
    }
  }

  /** Save current state under a user name (local + Google Apps Script). */
  async function saveUser(rawName) {
    const name = String(rawName || '').trim();
    if (!name) return { action: 'empty', name: '' };

    const current = mergeWithDefault({
      ...loadState(),
      updatedAt: Date.now()
    });
    const profiles = loadProfiles();
    profiles[name] = current;
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
    localStorage.setItem(ACTIVE_USER_KEY, name);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));

    try {
      await pushStateToRemote(name, current);
      return { action: 'saved', name, state: current, synced: true };
    } catch (err) {
      return { action: 'saved', name, state: current, synced: false, error: err.message };
    }
  }

  /** Load an existing user's saved state (remote first, fallback to local). */
  async function loadUser(rawName) {
    const name = String(rawName || '').trim();
    if (!name) return { action: 'empty', name: '' };

    const local = loadState();
    const apiKey = local.aiConfig && local.aiConfig.apiKey;

    try {
      const remoteRaw = await pullStateFromRemote(name);
      if (remoteRaw) {
        const merged = mergeWithDefault(remoteRaw, apiKey);
        const profiles = loadProfiles();
        profiles[name] = merged;
        localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
        localStorage.setItem(ACTIVE_USER_KEY, name);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
        setLastSyncAt(Date.now());
        return { action: 'loaded', source: 'cloud', name, state: merged };
      }
    } catch (err) {
      const profiles = loadProfiles();
      if (Object.prototype.hasOwnProperty.call(profiles, name)) {
        const fallback = mergeWithDefault(profiles[name], apiKey);
        localStorage.setItem(ACTIVE_USER_KEY, name);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback));
        return { action: 'loaded', source: 'local', name, state: fallback, error: err.message };
      }
      return { action: 'error', name, error: err.message };
    }

    const profiles = loadProfiles();
    if (!Object.prototype.hasOwnProperty.call(profiles, name)) {
      return { action: 'not_found', name };
    }

    const loaded = mergeWithDefault(profiles[name], apiKey);
    localStorage.setItem(ACTIVE_USER_KEY, name);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(loaded));
    return { action: 'loaded', source: 'local', name, state: loaded };
  }

  function exportBackupJson() {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      activeUser: getActiveUser() || DEFAULT_USER_ID,
      state: loadState(),
      profiles: loadProfiles()
    };
    return JSON.stringify(payload, null, 2);
  }

  function importBackupJson(jsonText) {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('올바른 백업 JSON 형식이 아닙니다.');
    }
    const nextState = mergeWithDefault(parsed.state || parsed);
    nextState.updatedAt = Date.now();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));

    if (parsed.profiles && typeof parsed.profiles === 'object') {
      localStorage.setItem(PROFILES_KEY, JSON.stringify(parsed.profiles));
    }
    if (parsed.activeUser && parsed.activeUser !== DEFAULT_USER_ID) {
      localStorage.setItem(ACTIVE_USER_KEY, String(parsed.activeUser));
    }

    scheduleRemoteSync(getEffectiveUserId(), nextState);
    return nextState;
  }

  function sanitizeCustomId(rawId, fallbackSeed) {
    const cleaned = String(rawId || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '-');
    if (cleaned) return cleaned;
    const seed = fallbackSeed || `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    return `custom-${seed}`;
  }

  function normalizeSharedExpression(raw, index = 0) {
    if (!raw || typeof raw !== 'object') return null;

    let src = raw;
    const nestedJson =
      raw.expressionJson || raw.payloadJson || raw.dataJson || raw.expressionData;
    if (typeof nestedJson === 'string' && nestedJson.trim()) {
      try {
        const parsed = JSON.parse(nestedJson);
        if (parsed && typeof parsed === 'object') {
          src = { ...raw, ...parsed };
        }
      } catch {
        // use raw as-is
      }
    } else if (nestedJson && typeof nestedJson === 'object') {
      src = { ...raw, ...nestedJson };
    }

    const expression = String(src.expression || src.word || '').trim();
    if (!expression) return null;

    const level = src.level === 'beginner' ? 'beginner' : 'intermediate';
    const meaning = String(src.meaning || '').trim() || '직접 추가한 표현';
    const contextTag = String(src.contextTag || '일상').trim() || '일상';
    const contextDesc =
      String(src.contextDesc || '').trim() ||
      `실제 ${contextTag} 상황에서 자주 쓰이는 표현이에요.`;

    const rawPrompts = Array.isArray(src.prompts)
      ? src.prompts.map((p) => String(p || '').trim()).filter(Boolean)
      : [];
    const prompt1 =
      rawPrompts[0] ||
      `일상 대화에서 "${meaning}"라는 의미로 "${expression}"을 넣어 자연스럽게 말해보세요.`;
    const prompt2 =
      rawPrompts[1] ||
      `다른 상황에서도 "${meaning}"의 뉘앙스를 살려 "${expression}"으로 한 문장 만들어 보세요.`;

    const rawExamples =
      src.examples && typeof src.examples === 'object' ? src.examples : {};
    const casual =
      String(rawExamples.casual || src.exampleCasual || '').trim() ||
      `I use "${expression}" all the time when talking with friends.`;
    const textbook =
      String(rawExamples.textbook || src.exampleTextbook || '').trim() || casual;
    const casualAlt =
      String(rawExamples.casualAlt || '').trim() || textbook || casual;

    const rawPron =
      src.pronunciation && typeof src.pronunciation === 'object'
        ? src.pronunciation
        : {};
    const hangul = String(rawPron.hangul || '').trim() || expression;
    const tip =
      String(rawPron.tip || '').trim() ||
      '원어민 TTS(0.75x / 1.0x)와 YouGlish·YouTube 링크로 실제 강세와 연음을 따라 말해 보세요.';
    const visual = Array.isArray(rawPron.visual)
      ? rawPron.visual
          .filter((t) => t && typeof t === 'object' && String(t.en || t.text || '').trim())
          .map((t, idx) => {
            const en = String(t.en || t.text || '').trim();
            const rawRole = String(t.role || '').toLowerCase().trim();
            const role =
              rawRole === 'stress'
                ? 'stress'
                : rawRole === 'weak' || rawRole === 'reduced'
                ? 'weak'
                : rawRole === 'link'
                ? 'link'
                : 'normal';
            const stress = typeof t.stress === 'boolean' ? t.stress : role === 'stress';
            return {
              id: String(t.id || `pv-${idx}`).trim(),
              en,
              ko: String(t.ko || '').trim(),
              stress,
              role,
              stressPart: String(t.stressPart || '').trim(),
              koStressPart: String(t.koStressPart || '').trim(),
              linkNext: Boolean(t.linkNext),
              pitch:
                t.pitch === 'rise-fall' || t.pitch === 'rise' || t.pitch === 'fall'
                  ? t.pitch
                  : 'none',
              label: String(t.label || '').trim()
            };
          })
      : null;

    const rawKeywords = Array.isArray(src.keywords)
      ? src.keywords.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean)
      : [];
    const exprLower = expression.toLowerCase();
    const keywords = Array.from(new Set([exprLower, ...rawKeywords]));

    const no =
      String(src.no || '').trim() ||
      `C${String(index + 1).padStart(2, '0')}`;

    const createdAt = parseUpdatedAt(src.createdAt) || Date.now();
    const id = sanitizeCustomId(src.id, `${createdAt}-${index}`);
    const sourceUrl = String(src.sourceUrl || '').trim();
    const sourceQuote = String(src.sourceQuote || '').trim();

    return {
      id,
      no,
      level,
      expression,
      ipa: String(src.ipa || '').trim(),
      meaning,
      konglish: String(src.konglish || '').trim() || '-',
      contextTag,
      contextDesc,
      prompts: [prompt1, prompt2],
      examples: {
        casual,
        textbook,
        casualAlt
      },
      pronunciation: {
        hangul,
        tip,
        ...(visual && visual.length ? { visual } : {})
      },
      grammarNote:
        String(src.grammarNote || '').trim() ||
        `"${expression}"은(는) "${meaning}"의 뜻으로 원어민이 자주 사용하는 표현이에요.`,
      keywords,
      sourceUrl,
      sourceQuote,
      isTitleEstimated: Boolean(src.isTitleEstimated),
      isCustom: true,
      createdBy: String(src.createdBy || raw.createdBy || '익명').trim() || '익명',
      createdAt
    };
  }

  function deduplicateExpressions(list) {
    const seen = new Set();
    const result = [];
    (Array.isArray(list) ? list : []).forEach((item, idx) => {
      const norm = normalizeSharedExpression(item, idx);
      if (!norm) return;
      const key = norm.expression.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      result.push(norm);
    });
    return result;
  }

  function getCachedSharedExpressions() {
    try {
      const raw = localStorage.getItem(SHARED_EXPRESSIONS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return deduplicateExpressions(parsed);
    } catch {
      return [];
    }
  }

  function saveCachedSharedExpressions(list) {
    const clean = deduplicateExpressions(list);
    try {
      localStorage.setItem(SHARED_EXPRESSIONS_KEY, JSON.stringify(clean));
    } catch (e) {
      console.warn('Failed to save shared expressions cache:', e);
    }
    return clean;
  }

  function extractSharedExpressionsPayload(json) {
    if (Array.isArray(json)) return json;
    if (!json || typeof json !== 'object') return null;
    if (json.ok === false || json.error) return null;
    if (Array.isArray(json.expressions)) return json.expressions;
    if (Array.isArray(json.data)) return json.data;
    if (Array.isArray(json.items)) return json.items;
    if (Array.isArray(json.records)) return json.records;
    if (Array.isArray(json.rows)) return json.rows;
    if (json.data && Array.isArray(json.data.expressions)) return json.data.expressions;
    return null;
  }

  /**
   * Fetch all shared expressions from Google Sheet (`expressions` tab) and cache locally.
   */
  async function fetchSharedExpressions() {
    const cached = getCachedSharedExpressions();
    const url = getWebAppUrl();
    if (!url) {
      return { ok: false, source: 'cache', expressions: cached, reason: 'no_url' };
    }

    try {
      const sep = url.includes('?') ? '&' : '?';
      const res = await fetch(
        `${url}${sep}action=expressions&_t=${Date.now()}`,
        {
          method: 'GET',
          redirect: 'follow',
          cache: 'no-store'
        }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!text) {
        return { ok: false, source: 'cache', expressions: cached, reason: 'empty_response' };
      }

      let json;
      try {
        json = JSON.parse(text);
      } catch {
        return { ok: false, source: 'cache', expressions: cached, reason: 'invalid_json' };
      }

      const remoteRows = extractSharedExpressionsPayload(json);
      if (!remoteRows) {
        return { ok: false, source: 'cache', expressions: cached, reason: 'unsupported_format' };
      }

      const remoteNormalized = deduplicateExpressions(remoteRows);
      // Preserve very recently added local items (< 2 min) in case GAS propagation is still settling
      const now = Date.now();
      const remoteKeys = new Set(remoteNormalized.map((e) => e.expression.toLowerCase()));
      const recentLocalOnly = cached.filter(
        (e) =>
          !remoteKeys.has(e.expression.toLowerCase()) &&
          now - parseUpdatedAt(e.createdAt) < 120000
      );

      const merged = saveCachedSharedExpressions([...remoteNormalized, ...recentLocalOnly]);
      return { ok: true, source: 'cloud', expressions: merged };
    } catch (err) {
      return {
        ok: false,
        source: 'cache',
        expressions: cached,
        error: err.message
      };
    }
  }

  /**
   * Add a new shared expression to local cache immediately and POST to Google Sheet `expressions` tab.
   */
  async function addSharedExpression(exprObj, createdBy) {
    const safeCreatedBy =
      String(createdBy || getActiveUser() || '익명').trim() || '익명';
    const cached = getCachedSharedExpressions();

    const normalized = normalizeSharedExpression(
      {
        ...exprObj,
        isCustom: true,
        createdBy: safeCreatedBy,
        createdAt: Date.now()
      },
      cached.length
    );

    if (!normalized) {
      return { ok: false, error: '유효한 표현 데이터가 아닙니다.' };
    }

    const updatedCache = saveCachedSharedExpressions([
      ...cached.filter(
        (item) => item.expression.toLowerCase() !== normalized.expression.toLowerCase()
      ),
      normalized
    ]);

    const url = getWebAppUrl();
    if (!url) {
      return {
        ok: true,
        synced: false,
        expression: normalized,
        expressions: updatedCache,
        reason: 'no_url'
      };
    }

    try {
      const body = JSON.stringify({
        action: 'add_expression',
        overwrite: Boolean(exprObj && exprObj._overwrite),
        expressionData: normalized,
        createdBy: safeCreatedBy
      });

      await fetch(url, {
        method: 'POST',
        mode: 'no-cors',
        redirect: 'follow',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body
      });

      setLastSyncAt(Date.now());
      return {
        ok: true,
        synced: true,
        expression: normalized,
        expressions: updatedCache
      };
    } catch (err) {
      return {
        ok: true,
        synced: false,
        expression: normalized,
        expressions: updatedCache,
        error: err.message
      };
    }
  }

  /**
   * Batch-add multiple shared expressions to local cache immediately and POST to Google Sheet
   * in chunks using action: 'add_expressions_batch'.
   */
  async function addSharedExpressionsBatch(items, createdBy, onProgress) {
    const safeCreatedBy =
      String(createdBy || getActiveUser() || '익명').trim() || '익명';
    const cached = getCachedSharedExpressions();
    const list = Array.isArray(items) ? items : [];
    const now = Date.now();

    const normalizedList = [];
    const seen = new Set();
    let offset = 0;

    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const normalized = normalizeSharedExpression(
        {
          ...raw,
          isCustom: true,
          createdBy: safeCreatedBy,
          createdAt: now + offset
        },
        cached.length + offset
      );
      if (!normalized) continue;
      const lower = normalized.expression.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      normalizedList.push(normalized);
      offset++;
    }

    if (!normalizedList.length) {
      return { ok: false, error: '저장할 유효한 표현 데이터가 없습니다.' };
    }

    const incomingKeys = new Set(
      normalizedList.map((item) => item.expression.toLowerCase())
    );
    const updatedCache = saveCachedSharedExpressions([
      ...cached.filter((item) => !incomingKeys.has(item.expression.toLowerCase())),
      ...normalizedList
    ]);

    const url = getWebAppUrl();
    if (!url) {
      return {
        ok: true,
        synced: false,
        count: normalizedList.length,
        expressions: updatedCache,
        reason: 'no_url'
      };
    }

    const CHUNK_SIZE = 35;
    const total = normalizedList.length;
    const totalChunks = Math.ceil(total / CHUNK_SIZE);
    let savedSoFar = 0;

    try {
      for (let c = 0; c < totalChunks; c++) {
        const chunk = normalizedList.slice(c * CHUNK_SIZE, (c + 1) * CHUNK_SIZE);
        const body = JSON.stringify({
          action: 'add_expressions_batch',
          expressions: chunk,
          createdBy: safeCreatedBy
        });

        await fetch(url, {
          method: 'POST',
          mode: 'no-cors',
          redirect: 'follow',
          headers: {
            'Content-Type': 'text/plain;charset=utf-8'
          },
          body
        });

        savedSoFar += chunk.length;
        if (typeof onProgress === 'function') {
          onProgress({
            saved: savedSoFar,
            total,
            chunkIndex: c + 1,
            totalChunks
          });
        }

        if (c < totalChunks - 1) {
          await new Promise((resolve) => setTimeout(resolve, 180));
        }
      }

      setLastSyncAt(Date.now());
      return {
        ok: true,
        synced: true,
        count: normalizedList.length,
        expressions: updatedCache
      };
    } catch (err) {
      return {
        ok: true,
        synced: false,
        count: normalizedList.length,
        expressions: updatedCache,
        error: err.message
      };
    }
  }

  function sanitizeMovieAudioUrl(rawUrl) {
    const clean = String(rawUrl || '').trim();
    if (!clean || /^blob:/i.test(clean)) return '';
    return clean;
  }

  function sanitizeMovieLineForStorage(raw, idx = 0) {
    if (!raw || typeof raw !== 'object') return null;
    const en = String(raw.en || raw.sentence || raw.text || '').trim();
    if (!en) return null;

    const startSec = Number(raw.startSec);
    const endSec = Number(raw.endSec);
    const id = String(raw.id || `mov-${String(idx + 1).padStart(3, '0')}`).trim();

    return {
      id,
      movieTitle: String(raw.movieTitle || raw.movie || raw.title || '기타 영화/영상').trim(),
      scene: String(raw.scene || raw.context || '대사 클립').trim(),
      startSec: Number.isFinite(startSec) && startSec >= 0 ? startSec : 0,
      endSec: Number.isFinite(endSec) && endSec > 0 ? endSec : 0,
      audioUrl: sanitizeMovieAudioUrl(raw.audioUrl || raw.audio || raw.clip || ''),
      en,
      ko: String(raw.ko || raw.translation || '').trim(),
      soundLinks: Array.isArray(raw.soundLinks)
        ? raw.soundLinks
        : String(raw.soundLinks || '').trim(),
      expressions: Array.isArray(raw.expressions)
        ? raw.expressions
        : String(raw.expressions || '').trim(),
      createdAt: parseUpdatedAt(raw.createdAt) || Date.now(),
      createdBy: String(raw.createdBy || '').trim()
    };
  }

  function getMovieLineDedupKey(line) {
    const id = String((line && line.id) || '').trim().toLowerCase();
    if (id) return `id:${id}`;
    return `en:${String((line && line.en) || '').trim().toLowerCase()}`;
  }

  function deduplicateMovieLines(list) {
    const seen = new Set();
    const result = [];
    (Array.isArray(list) ? list : []).forEach((item, idx) => {
      const norm = sanitizeMovieLineForStorage(item, idx);
      if (!norm) return;
      const key = getMovieLineDedupKey(norm);
      if (seen.has(key)) return;
      seen.add(key);
      result.push(norm);
    });
    return result;
  }

  function getCachedSharedMovieLines() {
    try {
      const raw = localStorage.getItem(SHARED_MOVIE_LINES_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return deduplicateMovieLines(parsed);
    } catch {
      return [];
    }
  }

  function saveCachedSharedMovieLines(list) {
    const clean = deduplicateMovieLines(list);
    try {
      localStorage.setItem(SHARED_MOVIE_LINES_KEY, JSON.stringify(clean));
    } catch (e) {
      console.warn('Failed to save shared movie lines cache:', e);
    }
    return clean;
  }

  function extractSharedMovieLinesPayload(json) {
    if (Array.isArray(json)) return json;
    if (!json || typeof json !== 'object') return null;
    if (json.ok === false || json.error) return null;
    if (Array.isArray(json.movie_lines)) return json.movie_lines;
    if (Array.isArray(json.movieLines)) return json.movieLines;
    if (Array.isArray(json.lines)) return json.lines;
    if (Array.isArray(json.data)) return json.data;
    if (Array.isArray(json.items)) return json.items;
    if (Array.isArray(json.records)) return json.records;
    if (Array.isArray(json.rows)) return json.rows;
    if (json.data && Array.isArray(json.data.movie_lines)) return json.data.movie_lines;
    if (json.data && Array.isArray(json.data.lines)) return json.data.lines;
    return null;
  }

  /**
   * Fetch shared movie lines from Google Sheet (`movie_lines` tab) and cache locally.
   */
  async function fetchSharedMovieLines() {
    const cached = getCachedSharedMovieLines();
    const url = getWebAppUrl();
    if (!url) {
      return { ok: false, source: 'cache', lines: cached, reason: 'no_url' };
    }

    try {
      const sep = url.includes('?') ? '&' : '?';
      const res = await fetch(
        `${url}${sep}action=movie_lines&_t=${Date.now()}`,
        {
          method: 'GET',
          redirect: 'follow',
          cache: 'no-store'
        }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!text) {
        return { ok: false, source: 'cache', lines: cached, reason: 'empty_response' };
      }

      let json;
      try {
        json = JSON.parse(text);
      } catch {
        return { ok: false, source: 'cache', lines: cached, reason: 'invalid_json' };
      }

      const remoteRows = extractSharedMovieLinesPayload(json);
      if (!remoteRows) {
        return { ok: false, source: 'cache', lines: cached, reason: 'unsupported_format' };
      }

      const remoteNormalized = deduplicateMovieLines(remoteRows);
      const now = Date.now();
      const remoteKeys = new Set(remoteNormalized.map(getMovieLineDedupKey));
      const recentLocalOnly = cached.filter(
        (item) =>
          !remoteKeys.has(getMovieLineDedupKey(item)) &&
          now - parseUpdatedAt(item.createdAt) < 120000
      );

      const merged = saveCachedSharedMovieLines([...remoteNormalized, ...recentLocalOnly]);
      return { ok: true, source: 'cloud', lines: merged };
    } catch (err) {
      return {
        ok: false,
        source: 'cache',
        lines: cached,
        error: err.message
      };
    }
  }

  /**
   * Batch-save movie lines to local cache immediately and POST to Google Sheet `movie_lines` tab.
   */
  async function saveSharedMovieLinesBatch(items, createdBy, onProgress) {
    const safeCreatedBy =
      String(createdBy || getActiveUser() || '익명').trim() || '익명';
    const cached = getCachedSharedMovieLines();
    const list = Array.isArray(items) ? items : [];
    const now = Date.now();

    const normalizedList = [];
    const seen = new Set();
    let offset = 0;

    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const normalized = sanitizeMovieLineForStorage(
        {
          ...raw,
          createdBy: String(raw.createdBy || safeCreatedBy).trim() || safeCreatedBy,
          createdAt: now + offset
        },
        cached.length + offset
      );
      if (!normalized) continue;
      const key = getMovieLineDedupKey(normalized);
      if (seen.has(key)) continue;
      seen.add(key);
      normalizedList.push(normalized);
      offset++;
    }

    if (!normalizedList.length) {
      return { ok: false, error: '저장할 유효한 대사 데이터가 없습니다.' };
    }

    const incomingKeys = new Set(normalizedList.map(getMovieLineDedupKey));
    const updatedCache = saveCachedSharedMovieLines([
      ...cached.filter((item) => !incomingKeys.has(getMovieLineDedupKey(item))),
      ...normalizedList
    ]);

    const url = getWebAppUrl();
    if (!url) {
      return {
        ok: true,
        synced: false,
        count: normalizedList.length,
        lines: updatedCache,
        reason: 'no_url'
      };
    }

    const CHUNK_SIZE = 35;
    const total = normalizedList.length;
    const totalChunks = Math.ceil(total / CHUNK_SIZE);
    let savedSoFar = 0;

    try {
      for (let c = 0; c < totalChunks; c++) {
        const chunk = normalizedList.slice(c * CHUNK_SIZE, (c + 1) * CHUNK_SIZE);
        const body = JSON.stringify({
          action: 'save_movie_lines_batch',
          items: chunk,
          createdBy: safeCreatedBy
        });

        await fetch(url, {
          method: 'POST',
          mode: 'no-cors',
          redirect: 'follow',
          headers: {
            'Content-Type': 'text/plain;charset=utf-8'
          },
          body
        });

        savedSoFar += chunk.length;
        if (typeof onProgress === 'function') {
          onProgress({
            saved: savedSoFar,
            total,
            chunkIndex: c + 1,
            totalChunks
          });
        }

        if (c < totalChunks - 1) {
          await new Promise((resolve) => setTimeout(resolve, 180));
        }
      }

      setLastSyncAt(Date.now());
      return {
        ok: true,
        synced: true,
        count: normalizedList.length,
        lines: updatedCache
      };
    } catch (err) {
      return {
        ok: true,
        synced: false,
        count: normalizedList.length,
        lines: updatedCache,
        error: err.message
      };
    }
  }

  function parseYouTubeVideoId(rawUrl) {
    const str = String(rawUrl || '').trim();
    if (!str) return '';
    try {
      const u = new URL(str);
      const host = u.hostname.replace(/^www\./i, '').toLowerCase();
      if (host === 'youtu.be') {
        const id = u.pathname.replace(/^\/+/, '').split('/')[0];
        return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : '';
      }
      if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
        const vParam = u.searchParams.get('v');
        if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;
        const parts = u.pathname.split('/').filter(Boolean);
        if (
          parts.length >= 2 &&
          ['shorts', 'embed', 'live', 'v'].includes(parts[0].toLowerCase()) &&
          /^[a-zA-Z0-9_-]{11}$/.test(parts[1])
        ) {
          return parts[1];
        }
      }
    } catch {
      // Fallback regex if partial URL
      const m = str.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([a-zA-Z0-9_-]{11})/);
      if (m) return m[1];
    }
    return '';
  }

  function decodeXmlEntities(str) {
    return String(str || '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  async function fetchYouTubeOembed(url) {
    try {
      const res = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
        { method: 'GET', cache: 'no-store' }
      );
      if (!res.ok) return null;
      const json = await res.json();
      return {
        title: String(json.title || '').trim(),
        author: String(json.author_name || '').trim()
      };
    } catch {
      return null;
    }
  }

  async function fetchYouTubePublicCaptionDirect(videoId) {
    const endpoints = [
      `https://video.google.com/timedtext?lang=en&v=${encodeURIComponent(videoId)}`,
      `https://video.google.com/timedtext?lang=en-US&v=${encodeURIComponent(videoId)}`,
      `https://video.google.com/timedtext?lang=en-GB&v=${encodeURIComponent(videoId)}`,
      `https://www.youtube.com/api/timedtext?lang=en&v=${encodeURIComponent(videoId)}`,
      `https://www.youtube.com/api/timedtext?lang=en&kind=asr&v=${encodeURIComponent(videoId)}`
    ];

    for (const ep of endpoints) {
      try {
        const res = await fetch(ep, { method: 'GET', cache: 'no-store' });
        if (!res.ok) continue;
        const body = await res.text();
        if (!body || (!body.includes('<text') && !body.includes('<p '))) continue;
        const text = decodeXmlEntities(body);
        if (text.length >= 60) return text;
      } catch {
        // CORS or unavailable
      }
    }
    return '';
  }

  async function fetchYouTubeTranscriptViaAppsScript(videoId, targetUrl = '') {
    const webAppUrl = getWebAppUrl();
    if (!webAppUrl || !videoId) return null;

    const sep = webAppUrl.includes('?') ? '&' : '?';
    let reqUrl = `${webAppUrl}${sep}action=youtube_transcript&videoId=${encodeURIComponent(videoId)}&_t=${Date.now()}`;
    if (targetUrl) {
      reqUrl += `&url=${encodeURIComponent(targetUrl)}`;
    }

    try {
      const res = await fetch(reqUrl, {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store'
      });
      if (!res.ok) return null;
      const raw = await res.text();
      if (!raw) return null;
      const json = JSON.parse(raw);
      if (!json || typeof json !== 'object' || json.ok === false || json.error) {
        return null;
      }
      const text = String(json.transcript || json.text || json.captions || '').trim();
      const title = String(json.title || '').trim();
      if (!text) return null;
      return {
        text,
        title,
        source: 'apps_script_youtube_transcript'
      };
    } catch {
      return null;
    }
  }

  async function fetchUrlViaAppsScript(targetUrl, videoId = '') {
    const webAppUrl = getWebAppUrl();
    if (!webAppUrl) return null;

    const sep = webAppUrl.includes('?') ? '&' : '?';
    let reqUrl = `${webAppUrl}${sep}action=fetch_url&url=${encodeURIComponent(targetUrl)}&_t=${Date.now()}`;
    if (videoId) {
      reqUrl += `&videoId=${encodeURIComponent(videoId)}`;
    }

    try {
      const res = await fetch(reqUrl, {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store'
      });
      if (!res.ok) return null;
      const raw = await res.text();
      if (!raw) return null;
      const json = JSON.parse(raw);
      if (!json || typeof json !== 'object' || json.ok === false || json.error) {
        return null;
      }
      const text = String(json.text || json.transcript || json.content || '').trim();
      const title = String(json.title || '').trim();
      if (!text && !title) return null;
      return {
        text,
        title,
        source: 'apps_script_fetch_url'
      };
    } catch {
      return null;
    }
  }

  /**
   * Fetch transcript or text content from a YouTube URL or general web URL.
   * Collection chain for YouTube:
   *   1) Google Apps Script `action=youtube_transcript` (and `action=fetch_url` fallback)
   *   2) Public YouTube timedtext caption endpoints
   * Never fabricates text if captions/content cannot be fetched.
   */
  async function fetchUrlContent(rawUrl) {
    const url = String(rawUrl || '').trim();
    if (!url) {
      return {
        ok: false,
        stage: 'invalid_url',
        isYouTube: false,
        error: 'URL을 입력해 주세요.'
      };
    }

    const videoId = parseYouTubeVideoId(url);
    if (videoId) {
      // 1) Parallel: oEmbed metadata + Apps Script action=youtube_transcript
      const [oembed, ytScriptRes] = await Promise.all([
        fetchYouTubeOembed(url),
        fetchYouTubeTranscriptViaAppsScript(videoId, url)
      ]);

      let title = (ytScriptRes && ytScriptRes.title) || (oembed && oembed.title) || '';
      const author = (oembed && oembed.author) || '';

      if (ytScriptRes && ytScriptRes.text && ytScriptRes.text.length >= 60) {
        return {
          ok: true,
          isYouTube: true,
          videoId,
          title,
          author,
          text: ytScriptRes.text,
          source: ytScriptRes.source
        };
      }

      // 1b) Secondary Apps Script action=fetch_url (in case only fetch_url is deployed)
      const fetchUrlRes = await fetchUrlViaAppsScript(url, videoId);
      if (fetchUrlRes && fetchUrlRes.title && !title) {
        title = fetchUrlRes.title;
      }
      if (fetchUrlRes && fetchUrlRes.text && fetchUrlRes.text.length >= 60) {
        return {
          ok: true,
          isYouTube: true,
          videoId,
          title,
          author,
          text: fetchUrlRes.text,
          source: fetchUrlRes.source
        };
      }

      // 2) Public timedtext / ASR caption attempt
      const directCaption = await fetchYouTubePublicCaptionDirect(videoId);
      if (directCaption && directCaption.length >= 60) {
        return {
          ok: true,
          isYouTube: true,
          videoId,
          title,
          author,
          text: directCaption,
          source: 'youtube_timedtext'
        };
      }

      return {
        ok: false,
        stage: 'transcript_unavailable',
        isYouTube: true,
        videoId,
        title,
        author,
        error:
          "[자막 없음/차단] 유튜브 자동 자막을 직접 가져오지 못했어요. 유튜브 '스크립트 표시'에서 복사해 붙여넣거나, 아래 [제목 기반 추정] 모드를 선택해 주세요."
      };
    }

    // General web page URL -> server-side fetch via Apps Script action=fetch_url
    const gasRes = await fetchUrlViaAppsScript(url, '');
    if (gasRes && gasRes.text && gasRes.text.length >= 60) {
      return {
        ok: true,
        isYouTube: false,
        title: gasRes.title || '',
        text: gasRes.text,
        source: gasRes.source
      };
    }

    return {
      ok: false,
      stage: 'webpage_unavailable',
      isYouTube: false,
      title: (gasRes && gasRes.title) || '',
      error:
        '[본문 수집 차단] 웹페이지 본문을 직접 가져오지 못했어요. 페이지의 영어 본문을 복사해 아래 자막·스크립트 입력란에 붙여넣어 주세요.'
    };
  }

  window.VloglishStorage = {
    DEFAULT_USER_ID,
    loadState,
    saveState,
    getEffectiveStreak,
    recordStudySession,
    recordReviewSession,
    recordShadowingCompletion,
    toggleBookmark,
    saveAiConfig,
    saveTtsConfig,
    getActiveUser,
    getEffectiveUserId,
    getSavedUserNames,
    getWebAppUrl,
    setWebAppUrl,
    getLastSyncAt,
    syncWithRemote,
    saveUser,
    loadUser,
    exportBackupJson,
    importBackupJson,
    getCachedSharedExpressions,
    fetchSharedExpressions,
    addSharedExpression,
    addSharedExpressionsBatch,
    normalizeSharedExpression,
    getCachedSharedMovieLines,
    fetchSharedMovieLines,
    saveSharedMovieLinesBatch,
    parseYouTubeVideoId,
    fetchYouTubeOembed,
    fetchUrlContent
  };
})();
