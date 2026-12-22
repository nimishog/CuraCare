import { clearToken, getToken } from './session.js';

export const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(message, status, body, retryAfter = null) {
    super(message);
    this.status = status;
    this.body = body;
    // Seconds the server asked us to wait (Retry-After on 429/503), if any.
    this.retryAfter = retryAfter;
  }
}

function retryAfterSeconds(response) {
  const value = response.headers.get('Retry-After');
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

/**
 * Calls the CuraCare API. Attaches the session token and unwraps
 * { success, data, message }. A 401 on an authenticated call means the
 * session ended (expired or signed out elsewhere): the token is dropped,
 * which signs the portal out.
 */
export async function api(path, { method = 'GET', body, auth: withAuth = true, token: explicitToken, signal } = {}) {
  // A Blob (e.g. a recording) is sent as-is with its own type; anything else as JSON.
  const isBlob = typeof Blob !== 'undefined' && body instanceof Blob;
  const headers = { 'Content-Type': isBlob ? body.type || 'application/octet-stream' : 'application/json' };
  const token = explicitToken ?? (withAuth ? getToken() : null);
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      signal,
      body: body === undefined || isBlob ? body : JSON.stringify(body),
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError('Cannot reach the server. Please check your connection.', 0);
  }

  const json = await response.json().catch(() => ({}));
  if (response.status === 401 && token && !explicitToken && token === getToken()) clearToken();
  if (!response.ok || json.success === false) {
    const fieldErrors = json.errors ? Object.values(json.errors).flat().join(', ') : '';
    throw new ApiError(fieldErrors || json.message || `Request failed (${response.status})`, response.status, json, retryAfterSeconds(response));
  }
  return json.data ?? json;
}
