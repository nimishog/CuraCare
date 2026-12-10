export { auth } from './firebase.js';
export { api, ApiError, API_URL } from './api.js';
export { signInWithToken, signInWithPassword, signOut, friendlyAuthError, useSession } from './auth.js';
export { useRealtime } from './realtime.js';

export const LANGUAGES = [
  { code: 'en', label: 'English', native: 'English' },
  { code: 'hi', label: 'Hindi', native: 'हिंदी' },
  { code: 'bn', label: 'Bengali', native: 'বাংলা' },
  { code: 'ml', label: 'Malayalam', native: 'മലയാളം' },
  { code: 'ta', label: 'Tamil', native: 'தமிழ்' },
];
