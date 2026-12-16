/**
 * LocalStorage + Google Apps Script Web App sync manager for progress, streak, bookmarks, and settings.
 */
(function () {
  const STORAGE_KEY = 'vloglish_daily_state_v1';
  const PROFILES_KEY = 'vloglish_user_profiles_v1';
  const ACTIVE_USER_KEY = 'vloglish_active_user_v1';
  const GS_WEBAPP_URL_KEY = 'vloglish_gs_webapp_url_v1';
  const LAST_SYNC_KEY = 'vloglish_last_sync_at_v1';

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
      bookmarks: [],
      weakIds: [],
      history: [],
      aiConfig: { provider: 'builtin', apiKey: '' }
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

  function mergeWithDefault(raw, preserveLocalApiKey = '') {
    const base = defaultState();
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      ...base,
      ...src,
      updatedAt: parseUpdatedAt(src.updatedAt),
      streak: { ...base.streak, ...(src.streak || {}) },
      completedIds: Array.isArray(src.completedIds) ? src.completedIds : [],
      bookmarks: Array.isArray(src.bookmarks) ? src.bookmarks : [],
      weakIds: Array.isArray(src.weakIds) ? src.weakIds : [],
      history: Array.isArray(src.history) ? src.history : [],
      aiConfig: {
        ...base.aiConfig,
        ...(src.aiConfig || {}),
        apiKey:
          (src.aiConfig && src.aiConfig.apiKey) || preserveLocalApiKey || ''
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
      bookmarks: Array.isArray(state.bookmarks) ? state.bookmarks : [],
      weakIds: Array.isArray(state.weakIds) ? state.weakIds : [],
      history: Array.isArray(state.history) ? state.history : [],
      aiConfig: {
        provider: (state.aiConfig && state.aiConfig.provider) || 'builtin',
        apiKey: ''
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
    state.aiConfig = { provider, apiKey: (apiKey || '').trim() };
    const saved = saveState(state);
    return saved.aiConfig;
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
          local.aiConfig && local.aiConfig.apiKey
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

  window.VloglishStorage = {
    DEFAULT_USER_ID,
    loadState,
    saveState,
    getEffectiveStreak,
    recordStudySession,
    recordReviewSession,
    toggleBookmark,
    saveAiConfig,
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
    importBackupJson
  };
})();
