import { systemPrisma, scopedPrisma, contextFor } from '../config/prisma.js';
import { findSession, userWithProfiles } from '../services/sessionService.js';

/**
 * Converts a User row (with role profiles) into the request user, or null if
 * the account can't be used. Throws a 403 error for doctors awaiting approval.
 */
export function toRequestUser(user) {
  if (!user || !user.isActive || user.deletedAt) return null;
  if (user.role === 'DOCTOR' && !user.doctorProfile) return null;
  if (user.role === 'DOCTOR' && !user.doctorProfile.isActive) {
    const err = new Error('Your doctor account is awaiting administrator approval');
    err.status = 403;
    throw err;
  }
  if (user.role === 'PATIENT' && !user.patientProfile) return null;
  if (user.role === 'HOSPITAL_ADMIN' && !user.hospitalAdminProfile) return null;

  return {
    id: user.id,
    loginId: user.loginId,
    email: user.email,
    role: user.role, // Always sourced from the database, never the token/frontend
    doctorProfileId: user.doctorProfile?.id ?? null,
    patientProfileId: user.patientProfile?.id ?? null,
    hospitalAdminProfileId: user.hospitalAdminProfile?.id ?? null,
    hospitalId: user.hospitalAdminProfile?.hospitalId ?? null,
  };
}

/** Loads the active CuraCare user matching `where` (see toRequestUser). */
export async function loadUser(where) {
  return toRequestUser(await systemPrisma.user.findUnique({ where, include: userWithProfiles }));
}

/** Resolves a session token to { user, sessionId }, or null. */
export async function resolveSession(token) {
  const session = await findSession(token);
  if (!session) return null;
  const user = toRequestUser(session.user);
  return user && { user, sessionId: session.sessionId };
}

export async function resolveUserFromToken(token) {
  return (await resolveSession(token))?.user ?? null;
}

/**
 * Protects routes that require an authenticated user.
 * Expects: Authorization: Bearer <session token>
 * Sets req.user, req.sessionId and req.db (a Prisma client bound to the user's RLS context).
 */
async function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token) {
    return res.status(401).json({ success: false, message: 'Missing or malformed Authorization header' });
  }

  let session;
  try {
    session = await resolveSession(token);
  } catch (err) {
    if (err?.status === 403) return res.status(403).json({ success: false, message: err.message });
    return next(err);
  }

  if (!session) {
    return res.status(401).json({ success: false, message: 'Your session has expired. Please sign in again.' });
  }

  req.user = session.user;
  req.sessionId = session.sessionId;
  req.db = scopedPrisma(contextFor(session.user));
  next();
}

export { authenticate };
