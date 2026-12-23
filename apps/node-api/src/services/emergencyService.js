import env from '../config/env.js';
import { systemPrisma as prisma } from '../config/prisma.js';
import { emitToDoctor, emitToHospital, emitToSession, emitToRoom } from './realtime.js';
import { scheduleEscalation } from './scheduler.js';
import { badRequest, forbidden, notFound } from '../utils/httpError.js';

/**
 * Records an emergency for a session, marks it ESCALATED and alerts every
 * doctor at the hospital, its admins and the session room. Nobody is assigned
 * automatically: the hospital admin assigns a doctor, or a doctor takes it by
 * responding. From then on it is that doctor's alone.
 */
export async function raiseEmergency(sessionId, reason) {
  const session = await prisma.intakeSession.findUnique({
    where: { id: sessionId },
    select: { id: true, doctorId: true, hospitalId: true },
  });
  if (!session) return null;

  await prisma.intakeSession.update({ where: { id: sessionId }, data: { status: 'ESCALATED' } });

  const alert = await prisma.emergencyAlert.create({
    data: { sessionId, flaggedReason: reason || 'Emergency detected' },
  });

  const payload = {
    alertId: alert.id,
    sessionId,
    doctorId: null,
    hospitalId: session.hospitalId,
    flaggedReason: alert.flaggedReason,
    timestamp: alert.createdAt.toISOString(),
  };
  await Promise.all([
    // Every doctor at the hospital (and its admins); with no hospital, the check-in's doctor.
    session.hospitalId ? emitToHospital(session.hospitalId, 'emergency_alert', payload) : emitToDoctor(session.doctorId, 'emergency_alert', payload),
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
 * Whether a doctor may respond to an alert: the doctor it is assigned to, or,
 * while it is assigned to nobody, any doctor at the session's hospital.
 */
async function doctorMayRespond(doctorProfileId, alert) {
  if (alert.doctorId) return alert.doctorId === doctorProfileId;
  if (alert.session.hospitalId) {
    return Boolean(await prisma.hospitalDoctor.findUnique({
      where: { hospitalId_doctorId: { hospitalId: alert.session.hospitalId, doctorId: doctorProfileId } },
    }));
  }
  return doctorCanAccessSession(doctorProfileId, alert.session);
}

/**
 * A doctor responds to an emergency: it becomes theirs and is resolved. Only
 * the assigned doctor may respond, or, while it is assigned to nobody, any
 * doctor at the session's hospital (the first response takes it).
 */
export async function acknowledgeAlert({ alertId, doctorProfileId, actionTaken }) {
  const alert = await prisma.emergencyAlert.findUnique({
    where: { id: alertId },
    include: { session: { select: { id: true, doctorId: true, hospitalId: true, departmentId: true } } },
  });
  if (!alert || alert.deletedAt) throw notFound('Alert not found');

  if (!(await doctorMayRespond(doctorProfileId, alert))) {
    throw forbidden(alert.doctorId ? 'This emergency is assigned to another doctor' : 'Not authorized to respond to this alert');
  }

  const now = new Date();
  const { count } = await prisma.emergencyAlert.updateMany({
    // Unassigned, or still assigned to them: two doctors racing can't both take it.
    where: { id: alertId, resolved: false, OR: [{ doctorId: null }, { doctorId: doctorProfileId }] },
    data: { doctorId: doctorProfileId, resolved: true, resolvedAt: now, acknowledgedAt: now, resolvedBy: doctorProfileId, actionTaken },
  });
  if (!count) throw badRequest('Alert already resolved');

  if (!alert.session.doctorId) {
    await prisma.intakeSession.updateMany({
      where: { id: alert.sessionId, doctorId: null },
      data: { doctorId: doctorProfileId },
    });
  }
  // The responding doctor is treating the patient: they may see the history.
  const { patientId } = await prisma.intakeSession.findUnique({ where: { id: alert.sessionId }, select: { patientId: true } });
  await prisma.doctorPatient.upsert({
    where: { doctorId_patientId: { doctorId: doctorProfileId, patientId } },
    create: { doctorId: doctorProfileId, patientId, reason: 'emergency' },
    update: {},
  });

  const payload = { alertId, sessionId: alert.sessionId, acknowledgedBy: doctorProfileId, timestamp: now.toISOString() };
  await Promise.all([
    emitToSession(alert.sessionId, 'emergency_acknowledged', payload),
    emitToHospital(alert.session.hospitalId, 'emergency_acknowledged', payload),
    emitToDoctor(alert.session.doctorId, 'emergency_acknowledged', payload),
  ]);

  return prisma.emergencyAlert.findUnique({ where: { id: alertId } });
}

// ---------------------------------------------------------------------------
// Hospital panel authority over its own emergencies. The hospital admin's DB
// role is read-only: the controller first proves ownership through their RLS
// view, then these system-context functions perform the change.
// ---------------------------------------------------------------------------

async function hospitalAlert(alertId, hospitalId) {
  const alert = await prisma.emergencyAlert.findUnique({
    where: { id: alertId },
    include: { session: { select: { id: true, doctorId: true, hospitalId: true } } },
  });
  if (!alert || alert.deletedAt || alert.session.hospitalId !== hospitalId) throw notFound('Emergency not found at this hospital');
  if (alert.resolved) throw badRequest('This emergency is already closed');
  return alert;
}

/** Assigns (or reassigns) an open emergency to an active doctor of the same hospital. */
export async function assignEmergencyDoctor({ alertId, hospitalId, doctorProfileId }) {
  const alert = await hospitalAlert(alertId, hospitalId);
  const doctor = await prisma.doctorProfile.findFirst({
    where: { id: doctorProfileId, isActive: true, deletedAt: null, hospitals: { some: { hospitalId } } },
    select: { id: true, doctorId: true, fullName: true },
  });
  if (!doctor) throw badRequest('Choose an active doctor who works at this hospital');
  if (alert.doctorId === doctor.id) throw badRequest(`Already assigned to Dr. ${doctor.fullName}`);

  const previousDoctorId = alert.doctorId;
  await prisma.tx(async (tx) => {
    // The doctor gets the check-in too, so they can open it (and the patient's history).
    await tx.intakeSession.update({ where: { id: alert.sessionId }, data: { doctorId: doctor.id } });
    await tx.emergencyAlert.update({ where: { id: alertId }, data: { doctorId: doctor.id } });
  });

  const payload = {
    alertId, sessionId: alert.sessionId, hospitalId, flaggedReason: alert.flaggedReason,
    newDoctorId: doctor.id, originalDoctorId: previousDoctorId, assignedBy: 'hospital', timestamp: new Date().toISOString(),
  };
  await Promise.all([
    emitToDoctor(doctor.id, 'emergency_alert', { ...payload, doctorId: doctor.id }),
    previousDoctorId && previousDoctorId !== doctor.id ? emitToDoctor(previousDoctorId, 'emergency_reassigned', payload) : null,
    emitToHospital(hospitalId, 'emergency_updated', payload), // the others' lists drop it
  ]);
  return { doctor };
}

/** Closes an open emergency on behalf of the hospital, recording the action taken. */
export async function closeEmergency({ alertId, hospitalId, actionTaken, actorUserId }) {
  const alert = await hospitalAlert(alertId, hospitalId);
  const now = new Date();
  const { count } = await prisma.emergencyAlert.updateMany({
    where: { id: alertId, resolved: false },
    data: { resolved: true, resolvedAt: now, acknowledgedAt: alert.acknowledgedAt ?? now, resolvedBy: actorUserId, actionTaken },
  });
  if (!count) throw badRequest('This emergency is already closed');

  const payload = { alertId, sessionId: alert.sessionId, acknowledgedBy: 'hospital', closedBy: 'hospital', timestamp: now.toISOString() };
  await Promise.all([
    emitToSession(alert.sessionId, 'emergency_acknowledged', payload), // the patient sees that help responded
    emitToDoctor(alert.session.doctorId, 'emergency_acknowledged', payload),
    emitToHospital(hospitalId, 'emergency_acknowledged', payload),
  ]);
  return prisma.emergencyAlert.findUnique({ where: { id: alertId } });
}
