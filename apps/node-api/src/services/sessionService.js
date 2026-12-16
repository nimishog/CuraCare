import { createHash, randomBytes } from 'node:crypto';
import { systemPrisma as db } from '../config/prisma.js';
import env from '../config/env.js';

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

/**
 * Looks up a session token. Returns { sessionId, user } (user with role
 * profiles) or null when the token is unknown or expired. One query.
 */
export async function findSession(token) {
  if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX) || token.length > 100) return null;
  // Runs on every request, so it's one joined query. (Prisma's `include` would
  // send a separate SELECT for the session, the user and each role profile.)
  const [row] = await db.tx((tx) => tx.$queryRaw`
    SELECT s."id" AS "sessionId", s."expiresAt",
           u."id", u."loginId", u."role"::text AS "role", u."email", u."isActive", u."deletedAt",
           d."id" AS "doctorProfileId", d."doctorId", d."isActive" AS "doctorActive",
           p."id" AS "patientProfileId", p."patientId",
           h."id" AS "hospitalAdminProfileId", h."hospitalId"
    FROM "AuthSession" s
    JOIN "User" u ON u."id" = s."userId"
    LEFT JOIN "DoctorProfile" d ON d."userId" = u."id"
    LEFT JOIN "PatientProfile" p ON p."userId" = u."id"
    LEFT JOIN "HospitalAdminProfile" h ON h."userId" = u."id"
    WHERE s."tokenHash" = ${hashToken(token)}`);
  if (!row) return null;
  const session = {
    id: row.sessionId,
    expiresAt: row.expiresAt,
    user: {
      id: row.id, loginId: row.loginId, role: row.role, email: row.email, isActive: row.isActive, deletedAt: row.deletedAt,
      doctorProfile: row.doctorProfileId ? { id: row.doctorProfileId, doctorId: row.doctorId, isActive: row.doctorActive } : null,
      patientProfile: row.patientProfileId ? { id: row.patientProfileId, patientId: row.patientId } : null,
      hospitalAdminProfile: row.hospitalAdminProfileId ? { id: row.hospitalAdminProfileId, hospitalId: row.hospitalId } : null,
    },
  };

  const remaining = session.expiresAt.getTime() - Date.now();
  if (remaining <= 0) {
    db.authSession.deleteMany({ where: { id: session.id } }).catch(() => {});
    return null;
  }
  // Sliding expiry, written at most about once per half-TTL (not on every request).
  // Awaited: on Lambda, work left running after the response may never finish.
  if (remaining < ttlMs() / 2) {
    await db.authSession.updateMany({ where: { id: session.id }, data: { expiresAt: new Date(Date.now() + ttlMs()) } });
  }
  return { sessionId: session.id, user: session.user };
}

export async function revokeSession(sessionId) {
  await db.authSession.deleteMany({ where: { id: sessionId } });
}

/** Signs a user out everywhere (password reset, deactivation). */
export async function revokeAllSessions(userId) {
  await db.authSession.deleteMany({ where: { userId } });
}
