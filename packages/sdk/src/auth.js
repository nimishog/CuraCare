import { useEffect, useState, useCallback } from 'react';
import { api } from './api.js';
import { clearToken, getToken, onTokenChange, setToken } from './session.js';

/** Stores a session token issued by the API (passwordless patients after the email code). */
export const signInWithToken = async (token) => setToken(token);

/** Email/password sign-in (providers, hospital admins, admins). Returns the CuraCare profile. */
export async function signInWithPassword(email, password, expectedRole) {
  const { token, user } = await api('/api/auth/login', {
    method: 'POST',
    body: { email: email.trim(), password },
    auth: false,
  });
  if (expectedRole && user.role !== expectedRole) {
    // Don't leave a session behind for an account that can't use this portal.
    await api('/api/auth/logout', { method: 'POST', token }).catch(() => {});
    throw new Error(`This account can't sign in here (${user.role.toLowerCase()} account).`);
  }
  setToken(token);
  return user;
}

export async function signOut() {
  try {
    if (getToken()) await api('/api/auth/logout', { method: 'POST' });
  } catch {
    // Signing out locally is what matters.
  }
  clearToken();
}

export function friendlyAuthError(err) {
  if (err?.status === 0) return 'Network error. Please check your connection.';
  return err?.message || 'Something went wrong.';
}

/**
 * Current CuraCare user: { status: 'loading' | 'signed-out' | 'signed-in', user, error }.
 * Restores the session on reload and verifies the role with the API.
 */
export function useSession(expectedRole) {
  const [state, setState] = useState({ status: 'loading', user: null, error: null });

  const refresh = useCallback(async () => {
    if (!getToken()) return setState((s) => ({ status: 'signed-out', user: null, error: s.error }));
    // A new token (just signed in): show loading, not "signed out", while it's checked.
    setState((s) => (s.status === 'signed-in' ? s : { status: 'loading', user: null, error: null }));
    try {
      const { user } = await api('/api/auth/me');
      if (expectedRole && user.role !== expectedRole) {
        await signOut();
        return setState({ status: 'signed-out', user: null, error: 'This account cannot use this portal.' });
      }
      setState({ status: 'signed-in', user, error: null });
    } catch (err) {
      if (err.status === 401 || err.status === 403) clearToken();
      setState({ status: 'signed-out', user: null, error: err.status === 403 ? err.message : null });
    }
  }, [expectedRole]);

  useEffect(() => {
    refresh();
    return onTokenChange(() => refresh());
  }, [refresh]);

  return { ...state, refresh };
}
