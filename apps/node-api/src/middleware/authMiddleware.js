import { systemPrisma, scopedPrisma, contextFor } from '../config/prisma.js';
import { findSession, findSessionWithPatientPage, tokenHashOf, userWithProfiles } from '../services/sessionService.js';
import { sessionCache } from '../services/sessionCache.js';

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

const MISSING_TOKEN = 'Missing or malformed Authorization header';
const EXPIRED = 'Your session has expired. Please sign in again.';
const FORBIDDEN = 'Forbidden: you do not have access to this resource';

const bearerToken = (req) => {
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
};

/**
 * Resolves a session token to { user, sessionId }, or null. Usable sessions
 * are cached briefly (sessionCache.js); doctors awaiting approval are not.
 */
async function resolveSession(token) {
  const hash = tokenHashOf(token);
  if (!hash) return null;
  const cached = sessionCache.get(hash);
  if (cached) return cached;

  const session = await findSession(token);
  if (!session) return null;
  const user = toRequestUser(session.user);
  if (!user) return null;
  sessionCache.set(hash, { sessionId: session.sessionId, user, expiresAt: session.expiresAt });
  return { user, sessionId: session.sessionId };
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
  const token = bearerToken(req);
  if (!token) return res.status(401).json({ success: false, message: MISSING_TOKEN });

  let session;
  try {
    session = await resolveSession(token);
  } catch (err) {
    if (err?.status === 403) return res.status(403).json({ success: false, message: err.message });
    return next(err);
  }

  if (!session) return res.status(401).json({ success: false, message: EXPIRED });

  req.user = session.user;
  req.sessionId = session.sessionId;
  req.db = scopedPrisma(contextFor(session.user));
  next();
}

/**
 * Sign-in check and page read in one database statement, for the patient
 * portal's busiest pages ('history', 'sessions'). Answers exactly as
 * authenticate + authorizeRole('PATIENT') would, then sends the page.
 */
function patientPage(page) {
  return async (req, res, next) => {
    const token = bearerToken(req);
    if (!token) return res.status(401).json({ success: false, message: MISSING_TOKEN });

    let found;
    let user;
    try {
      found = await findSessionWithPatientPage(token, page);
      user = found && toRequestUser(found.user);
    } catch (err) {
      if (err?.status === 403) return res.status(403).json({ success: false, message: err.message });
      return next(err);
    }

    if (!user) return res.status(401).json({ success: false, message: EXPIRED });
    if (user.role !== 'PATIENT') return res.status(403).json({ success: false, message: FORBIDDEN });
    if (!found.data) return res.status(401).json({ success: false, message: EXPIRED });

    sessionCache.set(tokenHashOf(token), { sessionId: found.sessionId, user, expiresAt: found.expiresAt });
    return res.status(200).json({ success: true, data: found.data });
  };
}

export { authenticate, patientPage };
