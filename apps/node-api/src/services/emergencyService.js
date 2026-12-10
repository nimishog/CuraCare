import env from '../config/env.js';
import { systemPrisma as prisma } from '../config/prisma.js';
import { assignmentService } from './assignmentService.js';
import { emitToDoctor, emitToHospital, emitToSession, emitToRoom } from './realtime.js';
import { scheduleEscalation } from './scheduler.js';
import { badRequest, forbidden, notFound } from '../utils/httpError.js';

/**
 * Records an emergency for a session, marks it ESCALATED and notifies the
 * assigned doctor (assigning one if needed), the hospital and the session room.
 */
export async function raiseEmergency(sessionId, reason) {
  let session = await prisma.intakeSession.findUnique({
    where: { id: sessionId },
    select: { id: true, doctorId: true, hospitalId: true },
  });
  if (!session) return null;

  await prisma.intakeSession.update({ where: { id: sessionId }, data: { status: 'ESCALATED' } });

  const doctorId = session.doctorId ?? (await assignmentService.assignDoctorToSession(sessionId));

  const alert = await prisma.emergencyAlert.create({
    data: { sessionId, doctorId, flaggedReason: reason || 'Emergency detected' },
  });

  const payload = {
    alertId: alert.id,
    sessionId,
    doctorId,
    hospitalId: session.hospitalId,
    flaggedReason: alert.flaggedReason,
    timestamp: alert.createdAt.toISOString(),
  };
  await Promise.all([
    emitToDoctor(doctorId, 'emergency_alert', payload),
    emitToHospital(session.hospitalId, 'emergency_alert', payload),
    emitToSession(sessionId, 'emergency_alert', { alertId: alert.id, sessionId }),
    emitToRoom('admin', 'emergency_alert', { alertId: alert.id, hospitalId: session.hospitalId }),
  ]);

  try {
    await scheduleEscalation(alert.id, env.emergency.escalationTimeoutMinutes * 60_000);
  } catch (err) {
    console.error(`[Emergency] Could not schedule escalation for ${alert.id}:`, err.message);
  }

  console.warn(`[Emergency] Session ${sessionId}: ${alert.flaggedReason}`);
  return alert;
}

/**
 * Whether a doctor may act on a session: the assigned doctor, or (for an
 * unassigned session) a doctor working at that hospital / in that department.
 */
export async function doctorCanAccessSession(doctorProfileId, session) {
  if (session.doctorId === doctorProfileId) return true;
  if (session.doctorId) return false;

  const doctor = await prisma.doctorProfile.findUnique({
    where: { id: doctorProfileId },
    select: { hospitals: { select: { hospitalId: true } }, departments: { select: { departmentId: true } } },
  });
  if (!doctor) return false;
  if (session.hospitalId) return doctor.hospitals.some((h) => h.hospitalId === session.hospitalId);
  if (session.departmentId) return doctor.departments.some((d) => d.departmentId === session.departmentId);
  return true; // no hospital/department: open queue
}

/**
 * Acknowledges and resolves an emergency alert. The assigned doctor, or any
 * doctor at the session's hospital (alerts are broadcast hospital-wide), may
 * respond. An unassigned session is taken over by the responding doctor.
 */
export async function acknowledgeAlert({ alertId, doctorProfileId, actionTaken }) {
  const alert = await prisma.emergencyAlert.findUnique({
    where: { id: alertId },
    include: { session: { select: { id: true, doctorId: true, hospitalId: true, departmentId: true } } },
  });
  if (!alert || alert.deletedAt) throw notFound('Alert not found');

  let allowed = await doctorCanAccessSession(doctorProfileId, alert.session);
  if (!allowed && alert.session.hospitalId) {
    allowed = Boolean(await prisma.hospitalDoctor.findUnique({
      where: { hospitalId_doctorId: { hospitalId: alert.session.hospitalId, doctorId: doctorProfileId } },
    }));
  }
  if (!allowed) throw forbidden('Not authorized to respond to this alert');

  const now = new Date();
  const { count } = await prisma.emergencyAlert.updateMany({
    where: { id: alertId, resolved: false },
    data: { resolved: true, resolvedAt: now, acknowledgedAt: now, resolvedBy: doctorProfileId, actionTaken },
  });
  if (!count) throw badRequest('Alert already resolved');

  if (!alert.session.doctorId) {
    await prisma.intakeSession.updateMany({
      where: { id: alert.sessionId, doctorId: null },
      data: { doctorId: doctorProfileId },
    });
  }

  const payload = { alertId, sessionId: alert.sessionId, acknowledgedBy: doctorProfileId, timestamp: now.toISOString() };
  await Promise.all([
    emitToSession(alert.sessionId, 'emergency_acknowledged', payload),
    emitToHospital(alert.session.hospitalId, 'emergency_acknowledged', payload),
    emitToDoctor(alert.session.doctorId, 'emergency_acknowledged', payload),
  ]);

  return prisma.emergencyAlert.findUnique({ where: { id: alertId } });
}
