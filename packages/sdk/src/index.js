import { api } from './api.js';
export { api, ApiError, API_URL } from './api.js';
export { signInWithToken, signInWithPassword, signOut, friendlyAuthError, useSession } from './auth.js';
export { getToken, onTokenChange } from './session.js';
export { useRealtime } from './realtime.js';

export const LANGUAGES = [
  { code: 'en', label: 'English', native: 'English' },
  { code: 'hi', label: 'Hindi', native: 'हिंदी' },
  { code: 'bn', label: 'Bengali', native: 'বাংলা' },
  { code: 'ml', label: 'Malayalam', native: 'മലയാളം' },
  { code: 'ta', label: 'Tamil', native: 'தமிழ்' },
];

/** Password reset (doctors, hospital admins, admins). */
export const requestPasswordReset = (email) => api('/api/auth/password/forgot', { method: 'POST', body: { email }, auth: false });
export const resetPassword = (body) => api('/api/auth/password/reset', { method: 'POST', body, auth: false });
