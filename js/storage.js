/**
 * LocalStorage manager for progress, streak, bookmarks, and optional AI API settings.
 */
(function () {
  const STORAGE_KEY = 'vloglish_daily_state_v1';
  const PROFILES_KEY = 'vloglish_user_profiles_v1';
  const ACTIVE_USER_KEY = 'vloglish_active_user_v1';
  const CLOUD_DB_URL_KEY = 'vloglish_cloud_db_url_v1';

  // 모든 기기에서 별도 설정 없이 바로 서버 동기화를 쓰려면 아래에 Firebase Realtime Database URL을 입력하세요.
  // 예: 'https://your-project-default-rtdb.firebaseio.com'
  const DEFAULT_CLOUD_DB_URL = '';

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
      streak: { count: 0, lastDate: null },
      completedIds: [],
      bookmarks: [],
      history: [],
      aiConfig: { provider: 'builtin', apiKey: '' }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return {
        ...defaultState(),
        ...parsed,
        streak: { ...defaultState().streak, ...(parsed.streak || {}) },
        aiConfig: { ...defaultState().aiConfig, ...(parsed.aiConfig || {}) }
      };
    } catch {
      return defaultState();
    }
  }

  function saveState(state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      const activeUser = getActiveUser();
      if (activeUser) {
        const profiles = loadProfiles();
        profiles[activeUser] = state;
        localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
        if (getCloudDbUrl()) {
          syncProfileToCloud(activeUser, state).catch(() => {});
        }
      }
    } catch (e) {
      console.warn('Failed to save state:', e);
    }
  }

  function normalizeDbUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
  }

  function getCloudDbUrl() {
    try {
      const stored = normalizeDbUrl(localStorage.getItem(CLOUD_DB_URL_KEY));
      return stored || normalizeDbUrl(DEFAULT_CLOUD_DB_URL);
    } catch {
      return normalizeDbUrl(DEFAULT_CLOUD_DB_URL);
    }
  }

  function setCloudDbUrl(url) {
    const clean = normalizeDbUrl(url);
    try {
      if (clean) localStorage.setItem(CLOUD_DB_URL_KEY, clean);
      else localStorage.removeItem(CLOUD_DB_URL_KEY);
    } catch (e) {
      console.warn('Failed to save cloud DB URL:', e);
    }
    return clean;
  }

  function toSafeProfileKey(name) {
    const bytes = new TextEncoder().encode(String(name || '').trim().toLowerCase());
    let bin = '';
    bytes.forEach((b) => {
      bin += String.fromCharCode(b);
    });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function sanitizeForCloud(name, state) {
    return {
      userName: name,
      updatedAt: Date.now(),
      streak: state.streak || { count: 0, lastDate: null },
      completedIds: Array.isArray(state.completedIds) ? state.completedIds : [],
      bookmarks: Array.isArray(state.bookmarks) ? state.bookmarks : [],
      history: Array.isArray(state.history) ? state.history : [],
      aiConfig: {
        provider: (state.aiConfig && state.aiConfig.provider) || 'builtin',
        apiKey: ''
      }
    };
  }

  async function syncProfileToCloud(name, state) {
    const dbUrl = getCloudDbUrl();
    if (!dbUrl) return { ok: false, reason: 'no_url' };
    const key = toSafeProfileKey(name);
    const payload = sanitizeForCloud(name, state);
    const res = await fetch(`${dbUrl}/profiles/${key}.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { ok: true };
  }

  async function fetchProfileFromCloud(name) {
    const dbUrl = getCloudDbUrl();
    if (!dbUrl) return null;
    const key = toSafeProfileKey(name);
    const res = await fetch(`${dbUrl}/profiles/${key}.json`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return data && typeof data === 'object' ? data : null;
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

  function getSavedUserNames() {
    return Object.keys(loadProfiles());
  }

  /** Save current state under a user name (local + cloud if configured). */
  async function saveUser(rawName) {
    const name = String(rawName || '').trim();
    if (!name) return { action: 'empty', name: '' };

    const profiles = loadProfiles();
    const current = loadState();
    profiles[name] = current;
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
    localStorage.setItem(ACTIVE_USER_KEY, name);

    if (!getCloudDbUrl()) {
      return { action: 'saved', name, state: current, synced: false };
    }

    try {
      await syncProfileToCloud(name, current);
      return { action: 'saved', name, state: current, synced: true };
    } catch (err) {
      return { action: 'saved', name, state: current, synced: false, error: err.message };
    }
  }

  /** Load an existing user's saved state (from cloud first if configured, else local). */
  async function loadUser(rawName) {
    const name = String(rawName || '').trim();
    if (!name) return { action: 'empty', name: '' };

    const localState = loadState();
    const dbUrl = getCloudDbUrl();

    if (dbUrl) {
      try {
        const cloudData = await fetchProfileFromCloud(name);
        if (cloudData) {
          const merged = {
            ...defaultState(),
            ...cloudData,
            streak: { ...defaultState().streak, ...(cloudData.streak || {}) },
            aiConfig: {
              ...defaultState().aiConfig,
              ...(cloudData.aiConfig || {}),
              apiKey: (localState.aiConfig && localState.aiConfig.apiKey) || ''
            }
          };
          const profiles = loadProfiles();
          profiles[name] = merged;
          localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
          localStorage.setItem(ACTIVE_USER_KEY, name);
          localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
          return { action: 'loaded', source: 'cloud', name, state: merged };
        }
      } catch (err) {
        return { action: 'error', name, error: err.message };
      }
    }

    const profiles = loadProfiles();
    if (!Object.prototype.hasOwnProperty.call(profiles, name)) {
      return { action: 'not_found', name, hasCloud: Boolean(dbUrl) };
    }

    const loaded = {
      ...defaultState(),
      ...profiles[name],
      streak: { ...defaultState().streak, ...(profiles[name].streak || {}) },
      aiConfig: { ...defaultState().aiConfig, ...(profiles[name].aiConfig || {}) }
    };
    localStorage.setItem(ACTIVE_USER_KEY, name);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(loaded));
    return { action: 'loaded', source: 'local', name, state: loaded };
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
      // Already studied today, keep streak count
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

    saveState(state);
    return state;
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
    saveState(state);
    return state.bookmarks.includes(id);
  }

  function saveAiConfig(provider, apiKey) {
    const state = loadState();
    state.aiConfig = { provider, apiKey: (apiKey || '').trim() };
    saveState(state);
    return state.aiConfig;
  }

  window.VloglishStorage = {
    loadState,
    saveState,
    getEffectiveStreak,
    recordStudySession,
    toggleBookmark,
    saveAiConfig,
    getActiveUser,
    getSavedUserNames,
    getCloudDbUrl,
    setCloudDbUrl,
    saveUser,
    loadUser
  };
})();
