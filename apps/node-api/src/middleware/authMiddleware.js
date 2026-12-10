import admin from '../config/firebase.js';
import { systemPrisma, scopedPrisma, contextFor } from '../config/prisma.js';

// Loads the active CuraCare user (with role profile IDs) matching `where`.
// Throws a 403 error for doctors awaiting approval; returns null otherwise.
export async function loadUser(where) {
  const user = await systemPrisma.user.findUnique({
    where,
    include: {
      doctorProfile: { select: { id: true, doctorId: true, isActive: true } },
      patientProfile: { select: { id: true, patientId: true } },
      hospitalAdminProfile: { select: { id: true, hospitalId: true } },
    },
  });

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
    firebaseUid: user.firebaseUid,
    loginId: user.loginId,
    role: user.role, // Always sourced from the database, never the token/frontend
    doctorProfileId: user.doctorProfile?.id ?? null,
    patientProfileId: user.patientProfile?.id ?? null,
    hospitalAdminProfileId: user.hospitalAdminProfile?.id ?? null,
    hospitalId: user.hospitalAdminProfile?.hospitalId ?? null,
  };
}

export async function resolveUserFromToken(token) {
  const decoded = await admin.auth().verifyIdToken(token, true);
  return loadUser({ firebaseUid: decoded.uid });
}

/**
 * Protects routes that require an authenticated user.
 * Expects: Authorization: Bearer <Firebase ID Token>
 * Sets req.user and req.db (a Prisma client bound to the user's RLS context).
 */
async function firebaseAuthMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token) {
    return res.status(401).json({ success: false, message: 'Missing or malformed Authorization header' });
  }

  let user;
  try {
    user = await resolveUserFromToken(token);
  } catch (err) {
    if (err?.status === 403) return res.status(403).json({ success: false, message: err.message });
    if (err?.code?.startsWith?.('auth/')) {
      return res.status(401).json({ success: false, message: 'Invalid or expired token' });
    }
    return next(err);
  }

  if (!user) {
    return res.status(401).json({ success: false, message: 'User profile not found or account inactive' });
  }

  req.user = user;
  req.db = scopedPrisma(contextFor(user));
  next();
}

export { firebaseAuthMiddleware };
