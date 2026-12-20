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

/** Step 2: stores the request once the code checks out, and tells the full admins. */
export async function submitRequest({ email, otpCode, fullName, reason }, requestIp) {
  if (!(await otpService.verify(email, PURPOSE, otpCode))) throw badRequest('Invalid or expired code');
  await assertCanRequest(email);

  const request = await prisma.adminAccessRequest.create({
    data: { email, fullName, reason, requestIp },
    select: { id: true, email: true, fullName: true, status: true, createdAt: true },
  });

  const reviewers = await prisma.user.findMany({
    where: { role: 'ADMIN', isActive: true, readOnly: false, deletedAt: null, email: { not: null } },
    select: { email: true },
  });
  await Promise.all(reviewers.map(({ email: to }) => notify(to, `CuraCare: ${fullName} asked for admin access`, [
    `${fullName} (${email}) asked to become a CuraCare platform admin.`,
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
      id: true, email: true, fullName: true, reason: true, status: true, createdAt: true,
      decidedAt: true, decisionNote: true, decidedBy: { select: { email: true } },
    },
  });
  return requests.map(({ decidedBy, ...r }) => ({ ...r, decidedBy: decidedBy?.email ?? null }));
}

async function pendingRequest(id) {
  const request = await prisma.adminAccessRequest.findUnique({ where: { id } });
  if (!request) throw notFound('Request not found');
  if (request.status !== 'PENDING') throw conflict(`This request was already ${request.status.toLowerCase()}`);
  return request;
}

/**
 * Approves a request: creates an ADMIN account with no password (the new admin
 * sets one with "Forgot password") and marks the request approved, together.
 */
export async function approveRequest(id, actor) {
  const request = await pendingRequest(id);
  if (await prisma.user.findUnique({ where: { email: request.email }, select: { id: true } })) throw conflict(ACCOUNT_EXISTS);

  let user;
  try {
    user = await createWithLoginId('A', (loginId) =>
      prisma.tx(async (tx) => {
        const created = await tx.user.create({ data: { loginId, role: 'ADMIN', email: request.email, emailVerified: true } });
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

  await notify(request.email, 'Your CuraCare admin access was approved', [
    `Hi ${request.fullName}, your request to become a CuraCare platform admin was approved.`,
    `To set your password, open the admin portal, choose "Forgot password?" and enter this email address: ${env.adminPortalUrl}`,
  ]);
  return { id, status: 'APPROVED', loginId: user.loginId, email: user.email };
}

export async function rejectRequest(id, actor, note) {
  const request = await pendingRequest(id);
  const { count } = await prisma.adminAccessRequest.updateMany({
    where: { id, status: 'PENDING' },
    data: { status: 'REJECTED', decidedAt: new Date(), decidedById: actor.id, decisionNote: note || null },
  });
  if (count !== 1) throw conflict('This request was already decided');

  await notify(request.email, 'Your CuraCare admin access request', [
    `Hi ${request.fullName}, your request to become a CuraCare platform admin was not approved.`,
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
