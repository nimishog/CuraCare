// The browser's session token (issued by the API at sign-in). Kept in
// localStorage so a reload stays signed in; each portal runs on its own
// origin, so each has its own session. Listeners hear sign-in and sign-out,
// including from other tabs of the same portal.
const KEY = 'cc-session';
const listeners = new Set();

const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return null; // storage disabled: the session lasts until the page closes
  }
};

let memoryToken = null;

export function getToken() {
  return storage()?.getItem(KEY) ?? memoryToken;
}

function notify() {
  for (const fn of listeners) fn(getToken());
}

export function setToken(token) {
  memoryToken = token;
  if (token) storage()?.setItem(KEY, token);
  else storage()?.removeItem(KEY);
  notify();
}

export const clearToken = () => setToken(null);

/** Calls fn(token) on every change; returns an unsubscribe function. */
export function onTokenChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      memoryToken = e.newValue;
      notify();
    }
  });
}
