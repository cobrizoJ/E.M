/**
 * LocalStorage manager for progress, streak, bookmarks, and optional AI API settings.
 */
(function () {
  const STORAGE_KEY = 'vloglish_daily_state_v1';
  const PROFILES_KEY = 'vloglish_user_profiles_v1';
  const ACTIVE_USER_KEY = 'vloglish_active_user_v1';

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
      }
    } catch (e) {
      console.warn('Failed to save state:', e);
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

  function getSavedUserNames() {
    return Object.keys(loadProfiles());
  }

  /** Save current state under a user name and set as active user. */
  function saveUser(rawName) {
    const name = String(rawName || '').trim();
    if (!name) return { action: 'empty', name: '' };

    const profiles = loadProfiles();
    const current = loadState();
    profiles[name] = current;
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
    localStorage.setItem(ACTIVE_USER_KEY, name);
    return { action: 'saved', name, state: current };
  }

  /** Load an existing user's saved state and set as active user. */
  function loadUser(rawName) {
    const name = String(rawName || '').trim();
    if (!name) return { action: 'empty', name: '' };

    const profiles = loadProfiles();
    if (!Object.prototype.hasOwnProperty.call(profiles, name)) {
      return { action: 'not_found', name };
    }

    const loaded = {
      ...defaultState(),
      ...profiles[name],
      streak: { ...defaultState().streak, ...(profiles[name].streak || {}) },
      aiConfig: { ...defaultState().aiConfig, ...(profiles[name].aiConfig || {}) }
    };
    localStorage.setItem(ACTIVE_USER_KEY, name);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(loaded));
    return { action: 'loaded', name, state: loaded };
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
    saveUser,
    loadUser
  };
})();
