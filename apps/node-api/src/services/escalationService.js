import { systemPrisma as prisma } from '../config/prisma.js';
import { emitToDoctor, emitToHospital } from './realtime.js';
import env from '../config/env.js';

const ESCALATION_TIMEOUT_MS = env.emergency.escalationTimeoutMinutes * 60_000;

/**
 * Escalates one emergency alert that nobody has taken in time (no doctor
 * responded and the hospital admin assigned no one): every doctor at the
 * hospital and its admins are alerted again. Idempotent: at most once.
 */
export async function escalateAlert(alertId) {
  const alert = await prisma.emergencyAlert.findUnique({
    where: { id: alertId },
    include: { session: { select: { id: true, doctorId: true, hospitalId: true } } },
  });
  // Already someone's (a doctor responded or the hospital admin assigned it): nothing to do.
  if (!alert || alert.resolved || alert.escalatedAt || alert.deletedAt || alert.doctorId) return false;

  // Claim the escalation first so concurrent runs can't both escalate.
  const { count } = await prisma.emergencyAlert.updateMany({
    where: { id: alertId, escalatedAt: null, resolved: false, doctorId: null },
    data: { escalatedAt: new Date() },
  });
  if (!count) return false;

  // Nobody is picked automatically: everyone at the hospital is alerted again,
  // marked unanswered, until a doctor responds or the hospital admin assigns one.
  const payload = {
    alertId,
    sessionId: alert.sessionId,
    doctorId: null,
    hospitalId: alert.session.hospitalId,
    flaggedReason: alert.flaggedReason,
    timestamp: new Date().toISOString(),
  };
  await (alert.session.hospitalId
    ? emitToHospital(alert.session.hospitalId, 'emergency_escalated', payload)
    : emitToDoctor(alert.session.doctorId, 'emergency_escalated', payload));

  console.log(`[Escalation] Alert ${alertId}: unanswered, everyone at the hospital alerted again`);
  return true;
}

/** Escalates every alert past the timeout (safety net; used by the local dev loop and the jobs Lambda). */
export async function sweepStaleAlerts() {
  const stale = await prisma.emergencyAlert.findMany({
    where: {
      resolved: false,
      escalatedAt: null,
      doctorId: null,
      deletedAt: null,
      createdAt: { lte: new Date(Date.now() - ESCALATION_TIMEOUT_MS) },
    },
    select: { id: true },
  });
  let escalated = 0;
  for (const { id } of stale) {
    if (await escalateAlert(id).catch((err) => console.error('[Escalation]', err.message))) escalated++;
  }
  return escalated;
}

let interval = null;

// Local development only: on AWS, EventBridge Scheduler triggers escalateAlert.
export function startLocalEscalationLoop() {
  if (interval) return;
  interval = setInterval(() => sweepStaleAlerts().catch(() => {}), 60_000);
  sweepStaleAlerts().catch(() => {});
}

export function stopLocalEscalationLoop() {
  clearInterval(interval);
  interval = null;
}
