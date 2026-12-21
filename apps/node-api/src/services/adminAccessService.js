// Platform admin access: people ask to become an admin, a full admin approves
// or rejects, and admins can revoke or restore each other. Everything runs in
// the system context; AdminAccessRequest is invisible to every other role.
import env from '../config/env.js';
import { systemPrisma as prisma } from '../config/prisma.js';
import { createWithLoginId } from '../utils/idGenerator.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/httpError.js';
import { logSafe } from '../utils/logSafe.js';
import { sendNoticeEmail } from './emailService.js';
import { otpService } from './otpService.js';
import { revokeAllSessions } from './sessionService.js';

const PURPOSE = 'ADMIN_ACCESS';

// What each requestable role is called, and where its portal is.
const ROLE = {
  ADMIN: { title: 'a CuraCare platform admin', portal: () => env.adminPortalUrl, prefix: 'A' },
  HOSPITAL_ADMIN: { title: 'a hospital admin', portal: () => env.hospitalPortalUrl, prefix: 'H' },
};
const roleTitle = (request) => (request.role === 'HOSPITAL_ADMIN' && request.hospital
  ? `the admin of ${request.hospital.name}`
  : ROLE[request.role].title);
const ACCOUNT_EXISTS = 'An account with this email already exists. Sign in instead, or use a different email.';
const ALREADY_PENDING = 'A request for this email is already waiting for review.';

async function assertCanRequest(email) {
  if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) throw conflict(ACCOUNT_EXISTS);
  if (await prisma.adminAccessRequest.findFirst({ where: { email, status: 'PENDING' }, select: { id: true } })) {
    throw conflict(ALREADY_PENDING);
  }
}

// Emails never block or fail the action they report: the request or decision
// is already saved, and the admin portal shows it either way.
async function notify(to, subject, paragraphs) {
  try {
    await sendNoticeEmail(to, subject, paragraphs);
  } catch (err) {
    console.error('[AdminAccess] Could not email %s: %s', logSafe(to), logSafe(err.message));
  }
}

/** Step 1: emails a code that proves the requester owns the address. */
export async function sendRequestCode(email, requestIp) {
  await assertCanRequest(email);
  await otpService.send(email, PURPOSE, requestIp);
}

/**
 * Step 2: stores the request once the code checks out, and tells the full
 * platform admins. role ADMIN (default) or HOSPITAL_ADMIN with a hospitalId.
 */
export async function submitRequest({ email, otpCode, fullName, reason, role = 'ADMIN', hospitalId }, requestIp) {
  let hospital = null;
  if (role === 'HOSPITAL_ADMIN') {
    hospital = await prisma.hospital.findFirst({ where: { id: hospitalId, deletedAt: null }, select: { id: true, name: true, city: true } });
    if (!hospital) throw badRequest('Choose a hospital from the list');
  }
  if (!(await otpService.verify(email, PURPOSE, otpCode))) throw badRequest('Invalid or expired code');
  await assertCanRequest(email);

  const request = await prisma.adminAccessRequest.create({
    data: { email, fullName, reason, requestIp, role, hospitalId: hospital?.id ?? null },
    select: { id: true, email: true, fullName: true, status: true, role: true, createdAt: true },
  });
  const what = roleTitle({ role, hospital });

  const reviewers = await prisma.user.findMany({
    where: { role: 'ADMIN', isActive: true, readOnly: false, deletedAt: null, email: { not: null } },
    select: { email: true },
  });
  await Promise.all(reviewers.map(({ email: to }) => notify(to, `CuraCare: ${fullName} asked for ${role === 'ADMIN' ? 'admin' : 'hospital admin'} access`, [
    `${fullName} (${email}) asked to become ${what}.`,
    `Their reason: "${reason}"`,
    `Approve or reject the request under Admins in the admin portal: ${env.adminPortalUrl}/admins`,
  ])));

  return request;
}

export async function listRequests(status) {
  const requests = await prisma.adminAccessRequest.findMany({
    where: status === 'all' ? {} : { status: status.toUpperCase() },
    orderBy: { createdAt: status === 'pending' ? 'asc' : 'desc' },
    take: 200,
    select: {
      id: true, email: true, fullName: true, reason: true, status: true, role: true, createdAt: true,
      hospital: { select: { id: true, name: true, city: true } },
      decidedAt: true, decisionNote: true, decidedBy: { select: { email: true } },
    },
  });
  return requests.map(({ decidedBy, ...r }) => ({ ...r, decidedBy: decidedBy?.email ?? null }));
}

async function pendingRequest(id) {
  const request = await prisma.adminAccessRequest.findUnique({
    where: { id },
    include: { hospital: { select: { id: true, name: true, deletedAt: true } } },
  });
  if (!request) throw notFound('Request not found');
  if (request.status !== 'PENDING') throw conflict(`This request was already ${request.status.toLowerCase()}`);
  return request;
}

/**
 * Approves a request: creates the account it asked for (a platform admin, or a
 * hospital admin with their hospital profile) with no password, and marks the
 * request approved, together. The new admin sets a password with "Forgot password".
 */
export async function approveRequest(id, actor) {
  const request = await pendingRequest(id);
  if (await prisma.user.findUnique({ where: { email: request.email }, select: { id: true } })) throw conflict(ACCOUNT_EXISTS);
  const isHospital = request.role === 'HOSPITAL_ADMIN';
  if (isHospital && (!request.hospital || request.hospital.deletedAt)) {
    throw conflict('The requested hospital no longer exists; reject this request');
  }

  let user;
  try {
    user = await createWithLoginId(ROLE[request.role].prefix, (loginId) =>
      prisma.tx(async (tx) => {
        const created = await tx.user.create({
          data: {
            loginId, role: request.role, email: request.email, emailVerified: true,
            ...(isHospital && {
              hospitalAdminProfile: { create: { hospitalId: request.hospitalId, fullName: request.fullName, email: request.email } },
            }),
          },
        });
        // Only a still-pending request may be approved (two admins clicking at once).
        const { count } = await tx.adminAccessRequest.updateMany({
          where: { id, status: 'PENDING' },
          data: { status: 'APPROVED', decidedAt: new Date(), decidedById: actor.id, userId: created.id },
        });
        if (count !== 1) throw conflict('This request was already decided');
        return created;
      }),
    );
  } catch (err) {
    if (err?.code === 'P2002') throw conflict(ACCOUNT_EXISTS);
    throw err;
  }

  const portal = isHospital ? 'hospital panel' : 'admin portal';
  await notify(request.email, 'Your CuraCare admin access was approved', [
    `Hi ${request.fullName}, your request to become ${roleTitle(request)} was approved.`,
    `To set your password, open the ${portal}, choose "Forgot password?" and enter this email address: ${ROLE[request.role].portal()}`,
  ]);
  return { id, status: 'APPROVED', role: request.role, loginId: user.loginId, email: user.email, hospital: request.hospital?.name ?? null };
}

export async function rejectRequest(id, actor, note) {
  const request = await pendingRequest(id);
  const { count } = await prisma.adminAccessRequest.updateMany({
    where: { id, status: 'PENDING' },
    data: { status: 'REJECTED', decidedAt: new Date(), decidedById: actor.id, decisionNote: note || null },
  });
  if (count !== 1) throw conflict('This request was already decided');

  await notify(request.email, 'Your CuraCare admin access request', [
    `Hi ${request.fullName}, your request to become ${roleTitle(request)} was not approved.`,
    ...(note ? [`Note from the admin: "${note}"`] : []),
  ]);
  return { id, status: 'REJECTED' };
}

/** Every platform admin, with the name from their approved request when there is one. */
export async function listAdmins() {
  const admins = await prisma.user.findMany({
    where: { role: 'ADMIN', deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true, loginId: true, email: true, isActive: true, readOnly: true, createdAt: true,
      passwordHash: true, adminRequestsGranted: { select: { fullName: true }, take: 1 },
    },
  });
  return admins.map(({ passwordHash, adminRequestsGranted, ...a }) => ({
    ...a,
    fullName: adminRequestsGranted[0]?.fullName ?? null,
    passwordSet: Boolean(passwordHash),
  }));
}

/**
 * Revokes (isActive false) or restores an admin. Admins can't revoke themselves,
 * and the last active full admin can't be revoked, so someone can always manage
 * the platform. Revoking signs the account out everywhere at once.
 */
export async function setAdminActive(targetId, actor, isActive) {
  if (targetId === actor.id) throw forbidden("You can't change your own admin access");
  const target = await prisma.user.findFirst({ where: { id: targetId, role: 'ADMIN', deletedAt: null } });
  if (!target) throw notFound('Admin not found');

  if (!isActive && !target.readOnly) {
    const others = await prisma.user.count({
      where: { role: 'ADMIN', isActive: true, readOnly: false, deletedAt: null, id: { not: targetId } },
    });
    if (others === 0) throw conflict('This is the last full admin; approve another admin first');
  }

  await prisma.user.update({ where: { id: targetId }, data: { isActive } });
  if (!isActive) await revokeAllSessions(targetId);
  return { id: targetId, loginId: target.loginId, email: target.email, isActive };
}
