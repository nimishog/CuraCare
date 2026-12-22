import { systemPrisma as prisma } from '../config/prisma.js';
import { assignmentService } from './assignmentService.js';
import { emitToDoctor, emitToHospital, emitToHospitalAdmins } from './realtime.js';
import env from '../config/env.js';

const ESCALATION_TIMEOUT_MS = env.emergency.escalationTimeoutMinutes * 60_000;

/**
 * Escalates one emergency alert if nobody acknowledged it: the session moves
 * to the least-loaded other doctor at the hospital and the hospital is
 * notified. Idempotent: an alert is escalated at most once.
 */
export async function escalateAlert(alertId) {
  const alert = await prisma.emergencyAlert.findUnique({
    where: { id: alertId },
    include: { session: { select: { id: true, doctorId: true, hospitalId: true } } },
  });
  if (!alert || alert.resolved || alert.escalatedAt || alert.deletedAt) return false;

  // Claim the escalation first so concurrent runs can't both escalate.
  const { count } = await prisma.emergencyAlert.updateMany({
    where: { id: alertId, escalatedAt: null, resolved: false },
    data: { escalatedAt: new Date() },
  });
  if (!count) return false;

  const originalDoctorId = alert.session.doctorId;
  const newDoctorId = await assignmentService.reassignEmergencySession(alert.sessionId, originalDoctorId);
  if (newDoctorId) {
    await prisma.emergencyAlert.update({ where: { id: alertId }, data: { doctorId: newDoctorId } });
  }

  const payload = {
    alertId,
    sessionId: alert.sessionId,
    originalDoctorId,
    newDoctorId,
    hospitalId: alert.session.hospitalId,
    flaggedReason: alert.flaggedReason,
    timestamp: new Date().toISOString(),
  };
  await Promise.all([
    emitToDoctor(newDoctorId, 'emergency_escalated', payload),
    emitToDoctor(originalDoctorId, 'emergency_reassigned', payload),
    // Moved to one doctor: only the admins are told; nobody free: every doctor is.
    (newDoctorId ? emitToHospitalAdmins : emitToHospital)(alert.session.hospitalId, 'emergency_escalated', payload),
  ]);

  console.log(`[Escalation] Alert ${alertId}: ${originalDoctorId ?? 'unassigned'} -> ${newDoctorId ?? 'hospital broadcast'}`);
  return true;
}

/** Escalates every alert past the timeout (safety net; used by the local dev loop and the jobs Lambda). */
export async function sweepStaleAlerts() {
  const stale = await prisma.emergencyAlert.findMany({
    where: {
      resolved: false,
      escalatedAt: null,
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
