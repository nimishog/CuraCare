// Shared configuration for the k6 tests. Everything is set with -e NAME=value.
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';

export const BASE_URL = (__ENV.BASE_URL || 'http://localhost:5000').replace(/\/+$/, '');
export const WS_URL = __ENV.WS_URL || `${BASE_URL.replace(/^http/, 'ws')}/ws`;

// Written by `npm run loadtest:seed` (apps/node-api). Path is relative to this file.
const USERS_FILE = __ENV.USERS_FILE || '../.data/users.json';

function loadUsers() {
  try {
    return JSON.parse(open(USERS_FILE));
  } catch (err) {
    throw new Error(`Cannot read ${USERS_FILE}. Run \`npm run loadtest:seed -w @curacare/node-api\` first (${err}).`);
  }
}

// SharedArray: parsed once and shared read-only by every VU (10k tokens would
// otherwise be copied into each VU's memory).
export const patients = new SharedArray('patients', () => loadUsers().patients);
export const doctors = new SharedArray('doctors', () => loadUsers().doctors);
export const hospitalAdmins = new SharedArray('hospitalAdmins', () => loadUsers().hospitalAdmins);
export const meta = new SharedArray('meta', () => {
  const u = loadUsers();
  return [{ hospitalId: u.hospitalId, departmentId: u.departmentId, expiresAt: u.expiresAt }];
})[0];

export const randomItem = (arr) => arr[Math.floor(Math.random() * arr.length)];

/** Fails fast in setup() when the seeded sessions have expired. */
export function checkSeed() {
  if (new Date(meta.expiresAt) < new Date()) {
    exec.test.abort(`The load-test sessions expired at ${meta.expiresAt}. Run loadtest:cleanup, then loadtest:seed again.`);
  }
  if (!patients.length || !doctors.length) exec.test.abort('The users file has no patients or doctors.');
}

export const authHeaders = (token) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });

/** Parses a duration like "90s", "10m" or "1h" into seconds. */
export function seconds(value) {
  const m = /^(\d+(?:\.\d+)?)(s|m|h)$/.exec(String(value).trim());
  if (!m) throw new Error(`Invalid duration "${value}" (use e.g. 90s, 10m, 1h)`);
  return Number(m[1]) * { s: 1, m: 60, h: 3600 }[m[2]];
}
