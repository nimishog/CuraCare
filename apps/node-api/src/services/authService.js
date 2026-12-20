import { createHash, randomBytes } from 'node:crypto';
import { systemPrisma as prisma } from '../config/prisma.js';
import env from '../config/env.js';
import { otpService } from './otpService.js';
import { createSession, revokeAllSessions, revokeSession, userWithProfiles } from './sessionService.js';
import { toRequestUser } from '../middleware/authMiddleware.js';
import { createWithLoginId } from '../utils/idGenerator.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from '../utils/password.js';
import { badRequest, conflict, HttpError, tooMany } from '../utils/httpError.js';

const REGISTRATION_TICKET_TTL_MS = 15 * 60_000;
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

// Auth flows run in the RLS "system" context: they look users up before the
// caller has an identity.

// ---------------------------------------------------------------------------
// Password accounts (doctors, hospital admins, admins): email + password,
// checked here. A correct password starts a server-side session.
// ---------------------------------------------------------------------------

const invalidCredentials = () => new HttpError(401, 'Invalid email or password');

export async function login(email, password) {
  const user = await prisma.user.findUnique({ where: { email }, include: userWithProfiles });
  if (!user?.passwordHash) {
    await burnPasswordCheck(password); // same timing as a wrong password
    throw invalidCredentials();
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
    throw tooMany(`Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or reset your password.`);
  }

  if (!(await verifyPassword(password, user.passwordHash))) {
    const { failedLogins } = await prisma.user.update({
      where: { id: user.id },
      data: { failedLogins: { increment: 1 } },
      select: { failedLogins: true },
    });
    if (failedLogins >= env.auth.maxFailedLogins) {
      await prisma.user.update({
        where: { id: user.id },
        data: { failedLogins: 0, lockedUntil: new Date(Date.now() + env.auth.lockMinutes * 60_000) },
      });
    }
    throw invalidCredentials();
  }

  if (user.failedLogins || user.lockedUntil) {
    await prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null } });
  }

  // Throws 403 for doctors awaiting approval; null for deactivated accounts.
  const requestUser = toRequestUser(user);
  if (!requestUser) throw invalidCredentials();

  return { token: await createSession(user.id), user: await getCurrentUser(requestUser) };
}

async function assertEmailFree(email) {
  if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
    throw conflict('Email already registered');
  }
}

// ---------------------------------------------------------------------------
// Doctors register with an emailed code (proving the address) and a password.
// ---------------------------------------------------------------------------

export async function sendDoctorRegistrationOTP(email, requestIp) {
  await assertEmailFree(email);
  await otpService.send(email, 'REGISTER_DOCTOR', requestIp);
}

export async function registerDoctor({
  email, otpCode, fullName, password, specialization, departmentIds, hospitalIds,
}) {
  await assertEmailFree(email);
  await assertIdsExist('department', departmentIds);
  await assertIdsExist('hospital', hospitalIds);

  if (!(await otpService.verify(email, 'REGISTER_DOCTOR', otpCode))) {
    throw badRequest('Invalid or expired OTP');
  }

  const passwordHash = await hashPassword(password);
  try {
    const user = await createWithLoginId('D', (loginId) =>
      prisma.user.create({
        data: {
          loginId,
          role: 'DOCTOR',
          email,
          passwordHash,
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
    if (err?.code === 'P2002') throw conflict('Email already registered'); // concurrent registration
    throw err;
  }
}

async function assertIdsExist(model, ids) {
  if (!ids.length) return;
  const count = await prisma[model].count({ where: { id: { in: ids }, deletedAt: null } });
  if (count !== new Set(ids).size) throw badRequest(`One or more ${model} IDs are invalid`);
}

// ---------------------------------------------------------------------------
// Patients: passwordless. Email OTP -> session token.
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

  try {
    const user = await createWithLoginId('P', (loginId) =>
      prisma.user.create({
        data: {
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
    if (err?.code === 'P2002') throw conflict('Email already registered');
    throw err;
  }
}

async function patientSession(user, profile) {
  const token = await createSession(user.id);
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

  if (user.role === 'HOSPITAL_ADMIN') {
    const p = await prisma.hospitalAdminProfile.findUnique({
      where: { id: user.hospitalAdminProfileId },
      include: { hospital: { select: { id: true, name: true, city: true } } },
    });
    return { id: user.id, role: user.role, loginId: user.loginId, fullName: p.fullName, email: p.email, hospital: p.hospital };
  }

  const { readOnly } = await prisma.user.findUnique({ where: { id: user.id }, select: { readOnly: true } });
  return { id: user.id, role: user.role, loginId: user.loginId, fullName: 'Administrator', email: user.email, readOnly };
}

/** Signs out the current browser only. */
export async function logout(sessionId) {
  await revokeSession(sessionId);
}

// ---------------------------------------------------------------------------
// Password reset (doctors, hospital admins, admins). Patients have no password.
// Responses never reveal whether an account exists.
// ---------------------------------------------------------------------------

async function passwordAccount(email) {
  const user = await prisma.user.findUnique({ where: { email } });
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
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(newPassword), failedLogins: 0, lockedUntil: null },
  });
  // Sign out everywhere: existing sessions used the old password.
  await revokeAllSessions(user.id);
}
