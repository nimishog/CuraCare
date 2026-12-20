import { createHash, randomBytes } from 'node:crypto';
import { basePrisma, systemPrisma as db } from '../config/prisma.js';
import env from '../config/env.js';
import { sessionCache } from './sessionCache.js';

// Server-side sessions. The browser holds a random 256-bit token; Postgres
// stores only its SHA-256, so the token itself is never at rest. A session
// expires after `env.auth.sessionTtlDays` without use, and signing out (or a
// password reset) deletes the rows, which takes effect on the next request.

const TOKEN_PREFIX = 'cc_';
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const ttlMs = () => env.auth.sessionTtlDays * 86_400_000;

export const userWithProfiles = {
  doctorProfile: { select: { id: true, doctorId: true, isActive: true } },
  patientProfile: { select: { id: true, patientId: true } },
  hospitalAdminProfile: { select: { id: true, hospitalId: true } },
};

/** Starts a session for `userId` and returns its token (shown to the client once). */
export async function createSession(userId) {
  const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
  await db.authSession.create({
    data: { tokenHash: hashToken(token), userId, expiresAt: new Date(Date.now() + ttlMs()) },
  });
  // Opportunistic cleanup of expired sessions (no cron job, so Neon can sleep).
  if (Math.random() < 0.05) {
    db.authSession.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {});
  }
  return token;
}

const validToken = (token) => typeof token === 'string' && token.startsWith(TOKEN_PREFIX) && token.length <= 100;

/** The token's SHA-256, or null for a token that can't be one of ours. */
export const tokenHashOf = (token) => (validToken(token) ? hashToken(token) : null);

/**
 * Turns a row of app_auth_session / app_patient_page into a session, applying
 * expiry and sliding expiry. Returns { sessionId, expiresAt, user } or null.
 */
async function toSession(row) {
  if (!row) return null;
  const user = {
    id: row.id, loginId: row.loginId, role: row.role, email: row.email, isActive: row.isActive, deletedAt: row.deletedAt,
    doctorProfile: row.doctorProfileId ? { id: row.doctorProfileId, doctorId: row.doctorId, isActive: row.doctorActive } : null,
    patientProfile: row.patientProfileId ? { id: row.patientProfileId, patientId: row.patientId } : null,
    hospitalAdminProfile: row.hospitalAdminProfileId ? { id: row.hospitalAdminProfileId, hospitalId: row.hospitalId } : null,
  };

  let { expiresAt } = row;
  const remaining = expiresAt.getTime() - Date.now();
  if (remaining <= 0) {
    db.authSession.deleteMany({ where: { id: row.sessionId } }).catch(() => {});
    return null;
  }
  // Sliding expiry, written at most about once per half-TTL (not on every request).
  // Awaited: on Lambda, work left running after the response may never finish.
  if (remaining < ttlMs() / 2) {
    expiresAt = new Date(Date.now() + ttlMs());
    await db.authSession.updateMany({ where: { id: row.sessionId }, data: { expiresAt } });
  }
  return { sessionId: row.sessionId, expiresAt, user };
}

/**
 * Looks up a session token. Returns { sessionId, expiresAt, user } (user with
 * role profiles) or null when the token is unknown or expired. One query.
 */
export async function findSession(token) {
  if (!validToken(token)) return null;
  // Runs on every request: one statement, and the function's plan is cached per
  // database connection (see migration 20261219120000_auth_session_function).
  const [row] = await basePrisma.$queryRaw`SELECT * FROM app_auth_session(${hashToken(token)})`;
  return toSession(row);
}

/**
 * Looks up a session token and, for a valid patient session, reads one patient
 * page ('history' or 'sessions') in the same statement under the patient's RLS
 * context (migration 20261220120000_patient_page_function). Returns the session
 * as findSession does, plus `data` (null unless the session is a valid patient's).
 */
export async function findSessionWithPatientPage(token, page) {
  if (!validToken(token)) return null;
  const [row] = await basePrisma.$queryRaw`SELECT * FROM app_patient_page(${hashToken(token)}, ${page})`;
  const session = await toSession(row);
  return session && { ...session, data: row.data };
}

export async function revokeSession(sessionId) {
  sessionCache.forgetSession(sessionId);
  await db.authSession.deleteMany({ where: { id: sessionId } });
}

/** Signs a user out everywhere (password reset, deactivation). */
export async function revokeAllSessions(userId) {
  sessionCache.forgetUser(userId);
  await db.authSession.deleteMany({ where: { userId } });
}
