import { createHash, randomBytes } from 'node:crypto';
import admin from '../config/firebase.js';
import { systemPrisma as prisma } from '../config/prisma.js';
import env from '../config/env.js';
import { otpService } from './otpService.js';
import { createWithLoginId } from '../utils/idGenerator.js';
import { badRequest, conflict, HttpError } from '../utils/httpError.js';

const REGISTRATION_TICKET_TTL_MS = 15 * 60_000;
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

// Auth flows run in the RLS "system" context: they look users up before the
// caller has an identity.

// ---------------------------------------------------------------------------
// Doctors: email + password accounts in Firebase. The email is proven with an
// OTP before the account is created; login happens client-side with the
// Firebase SDK (signInWithEmailAndPassword).
// ---------------------------------------------------------------------------

export async function sendDoctorRegistrationOTP(email, requestIp) {
  const existing = await prisma.doctorProfile.findUnique({ where: { email } });
  if (existing) throw conflict('Email already registered');
  await otpService.send(email, 'REGISTER_DOCTOR', requestIp);
}

export async function registerDoctor({
  email, otpCode, fullName, password, specialization, departmentIds, hospitalIds,
}) {
  const existing = await prisma.doctorProfile.findUnique({ where: { email } });
  if (existing) throw conflict('Email already registered');

  await assertIdsExist('department', departmentIds);
  await assertIdsExist('hospital', hospitalIds);

  if (!(await otpService.verify(email, 'REGISTER_DOCTOR', otpCode))) {
    throw badRequest('Invalid or expired OTP');
  }

  let firebaseUser;
  try {
    firebaseUser = await admin.auth().createUser({
      email, password, displayName: fullName, emailVerified: true,
    });
  } catch (err) {
    if (err?.code === 'auth/email-already-exists') throw conflict('Email already registered');
    if (err?.code === 'auth/invalid-password') throw badRequest(err.message);
    throw err;
  }

  try {
    const user = await createWithLoginId('D', (loginId) =>
      prisma.user.create({
        data: {
          firebaseUid: firebaseUser.uid,
          loginId,
          role: 'DOCTOR',
          emailVerified: true,
          doctorProfile: {
            create: {
              doctorId: loginId,
              fullName,
              email,
              specialization,
              isActive: env.doctorAutoApprove,
              departments: { create: departmentIds.map((departmentId) => ({ departmentId })) },
              hospitals: { create: hospitalIds.map((hospitalId) => ({ hospitalId })) },
            },
          },
        },
      }),
    );
    return { D_ID: user.loginId, pendingApproval: !env.doctorAutoApprove };
  } catch (err) {
    await admin.auth().deleteUser(firebaseUser.uid).catch(() => {});
    throw err;
  }
}

async function assertIdsExist(model, ids) {
  if (!ids.length) return;
  const count = await prisma[model].count({ where: { id: { in: ids }, deletedAt: null } });
  if (count !== new Set(ids).size) throw badRequest(`One or more ${model} IDs are invalid`);
}

// ---------------------------------------------------------------------------
// Patients: passwordless. Email OTP -> Firebase custom token.
// A new email gets a short-lived registration ticket instead of a token, so
// the account is only created after the email has been proven.
// ---------------------------------------------------------------------------

export async function sendPatientOTP(email, requestIp) {
  await otpService.send(email, 'PATIENT_AUTH', requestIp);
}

export async function verifyPatientOTP(email, otpCode) {
  if (!(await otpService.verify(email, 'PATIENT_AUTH', otpCode))) {
    throw badRequest('Invalid or expired OTP');
  }

  const profile = await prisma.patientProfile.findUnique({
    where: { email },
    include: { user: true },
  });

  if (profile) {
    if (!profile.user.isActive || profile.user.deletedAt) {
      throw new HttpError(403, 'Account is inactive');
    }
    return { needsRegistration: false, ...(await patientSession(profile.user, profile)) };
  }

  const registrationToken = randomBytes(32).toString('hex');
  await prisma.registrationTicket.create({
    data: { tokenHash: hashToken(registrationToken), email, expiresAt: new Date(Date.now() + REGISTRATION_TICKET_TTL_MS) },
  });
  prisma.registrationTicket.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {});
  return { needsRegistration: true, registrationToken };
}

export async function registerPatient({ registrationToken, fullName, dateOfBirth, bloodType }) {
  // Single use: delete and read in one statement.
  const ticket = await prisma.registrationTicket
    .delete({ where: { tokenHash: hashToken(registrationToken) } })
    .catch(() => null);
  if (!ticket || ticket.expiresAt < new Date()) {
    throw badRequest('Registration link expired. Please verify your email again.');
  }
  const { email } = ticket;

  const existing = await prisma.patientProfile.findUnique({ where: { email } });
  if (existing) throw conflict('Email already registered');

  const firebaseUser = await admin.auth().createUser({ displayName: fullName });

  try {
    const user = await createWithLoginId('P', (loginId) =>
      prisma.user.create({
        data: {
          firebaseUid: firebaseUser.uid,
          loginId,
          role: 'PATIENT',
          emailVerified: true,
          patientProfile: {
            create: { patientId: loginId, fullName, email, dateOfBirth: new Date(dateOfBirth), bloodType },
          },
        },
        include: { patientProfile: true },
      }),
    );
    return patientSession(user, user.patientProfile);
  } catch (err) {
    await admin.auth().deleteUser(firebaseUser.uid).catch(() => {});
    throw err;
  }
}

async function patientSession(user, profile) {
  const token = await admin.auth().createCustomToken(user.firebaseUid);
  return {
    token,
    user: {
      id: user.id,
      role: 'PATIENT',
      P_ID: profile.patientId,
      fullName: profile.fullName,
      email: profile.email,
      dateOfBirth: profile.dateOfBirth,
    },
  };
}

// ---------------------------------------------------------------------------

export async function resendOTP(email, purpose, requestIp) {
  if (purpose === 'REGISTER_DOCTOR') return sendDoctorRegistrationOTP(email, requestIp);
  return sendPatientOTP(email, requestIp);
}

export async function getCurrentUser(user) {
  if (user.role === 'DOCTOR') {
    const p = await prisma.doctorProfile.findUnique({
      where: { id: user.doctorProfileId },
      include: {
        departments: { select: { department: { select: { id: true, name: true } } } },
        hospitals: { select: { hospital: { select: { id: true, name: true, city: true } } } },
      },
    });
    return {
      id: user.id,
      role: user.role,
      D_ID: p.doctorId,
      fullName: p.fullName,
      email: p.email,
      specialization: p.specialization,
      departments: p.departments.map((d) => d.department),
      hospitals: p.hospitals.map((h) => h.hospital),
    };
  }

  if (user.role === 'PATIENT') {
    const p = await prisma.patientProfile.findUnique({ where: { id: user.patientProfileId } });
    return {
      id: user.id,
      role: user.role,
      P_ID: p.patientId,
      fullName: p.fullName,
      email: p.email,
      dateOfBirth: p.dateOfBirth,
      bloodType: p.bloodType,
    };
  }

  const { email } = await admin.auth().getUser(user.firebaseUid).catch(() => ({}));
  if (user.role === 'HOSPITAL_ADMIN') {
    const p = await prisma.hospitalAdminProfile.findUnique({
      where: { id: user.hospitalAdminProfileId },
      include: { hospital: { select: { id: true, name: true, city: true } } },
    });
    return { id: user.id, role: user.role, loginId: user.loginId, fullName: p.fullName, email: p.email, hospital: p.hospital };
  }

  return { id: user.id, role: user.role, loginId: user.loginId, fullName: 'Administrator', email };
}

export async function logout(firebaseUid) {
  // Invalidates refresh tokens; verifyIdToken(checkRevoked) then rejects
  // ID tokens issued before this moment.
  await admin.auth().revokeRefreshTokens(firebaseUid);
}

// ---------------------------------------------------------------------------
// Password reset (doctors, hospital admins, admins). Patients have no password.
// Responses never reveal whether an account exists.
// ---------------------------------------------------------------------------

async function passwordAccount(email) {
  const fbUser = await admin.auth().getUserByEmail(email).catch(() => null);
  if (!fbUser) return null;
  const user = await prisma.user.findUnique({ where: { firebaseUid: fbUser.uid } });
  if (!user || user.role === 'PATIENT' || !user.isActive || user.deletedAt) return null;
  return user;
}

export async function requestPasswordReset(email, requestIp) {
  if (!(await passwordAccount(email))) return; // same response either way
  try {
    await otpService.send(email, 'PASSWORD_RESET', requestIp);
  } catch (err) {
    // A cooldown would only happen for real accounts: hide it to avoid enumeration.
    if (err.status !== 429) throw err;
  }
}

export async function resetPassword({ email, otpCode, newPassword }) {
  if (!(await otpService.verify(email, 'PASSWORD_RESET', otpCode))) {
    throw badRequest('Invalid or expired code');
  }
  const user = await passwordAccount(email);
  if (!user) throw badRequest('Invalid or expired code');
  await admin.auth().updateUser(user.firebaseUid, { password: newPassword });
  // Sign out everywhere: existing sessions used the old password.
  await admin.auth().revokeRefreshTokens(user.firebaseUid);
}
