import { useEffect, useState, useCallback } from 'react';
import {
  onAuthStateChanged,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import { auth } from './firebase.js';
import { api } from './api.js';

/** Signs in with a Firebase custom token issued by the API (passwordless patients). */
export const signInWithToken = (token) => signInWithCustomToken(auth, token);

/** Email/password sign-in (providers, admins). Returns the CuraCare profile. */
export async function signInWithPassword(email, password, expectedRole) {
  await signInWithEmailAndPassword(auth, email.trim(), password);
  try {
    const { user } = await api('/api/auth/me');
    if (expectedRole && user.role !== expectedRole) {
      throw new Error(`This account can't sign in here (${user.role.toLowerCase()} account).`);
    }
    return user;
  } catch (err) {
    await firebaseSignOut(auth);
    throw err;
  }
}

export async function signOut() {
  try {
    if (auth.currentUser) await api('/api/auth/logout', { method: 'POST' });
  } catch {
    // Signing out locally is what matters.
  }
  await firebaseSignOut(auth);
}

export function friendlyAuthError(err) {
  switch (err?.code) {
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return 'Invalid email or password.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please try again later.';
    case 'auth/network-request-failed':
      return 'Network error. Please check your connection.';
    default:
      return err?.message || 'Something went wrong.';
  }
}

/**
 * Current CuraCare user: { status: 'loading' | 'signed-out' | 'signed-in', user, error }.
 * Restores the session on reload and verifies the role with the API.
 */
export function useSession(expectedRole) {
  const [state, setState] = useState({ status: 'loading', user: null, error: null });

  const refresh = useCallback(async () => {
    if (!auth.currentUser) return setState({ status: 'signed-out', user: null, error: null });
    try {
      const { user } = await api('/api/auth/me');
      if (expectedRole && user.role !== expectedRole) {
        await firebaseSignOut(auth);
        return setState({ status: 'signed-out', user: null, error: 'This account cannot use this portal.' });
      }
      setState({ status: 'signed-in', user, error: null });
    } catch (err) {
      if (err.status === 401 || err.status === 403) await firebaseSignOut(auth);
      setState({ status: 'signed-out', user: null, error: err.status === 403 ? err.message : null });
    }
  }, [expectedRole]);

  useEffect(() => onAuthStateChanged(auth, () => refresh()), [refresh]);

  return { ...state, refresh };
}
