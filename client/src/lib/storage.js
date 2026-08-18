const TOKEN_PREFIX = 'chess:token:';
const NAME_KEY = 'chess:name';

function safe(fn, fallback = null) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

export const getToken = (gameId) => safe(() => localStorage.getItem(TOKEN_PREFIX + gameId));
export const setToken = (gameId, token) =>
  safe(() => localStorage.setItem(TOKEN_PREFIX + gameId, token));
export const clearToken = (gameId) => safe(() => localStorage.removeItem(TOKEN_PREFIX + gameId));

export const getName = () => safe(() => localStorage.getItem(NAME_KEY)) || '';
export const setName = (name) => safe(() => localStorage.setItem(NAME_KEY, name));
