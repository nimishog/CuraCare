import { systemPrisma } from '../config/prisma.js';
import { assignmentService, ACTIVE_STATUSES } from '../services/assignmentService.js';
import { acknowledgeAlert, doctorCanAccessSession } from '../services/emergencyService.js';
import { emitToSession, emitToPatient } from '../services/realtime.js';
import { embedRecord, answerAboutPatient } from '../services/ragService.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/httpError.js';

const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

const patientSummary = { id: true, patientId: true, fullName: true, dateOfBirth: true, bloodType: true };

/**
 * Name/age summaries for patients of check-ins the doctor can see. Row-level
 * security shows a doctor only their own patients' profiles; a check-in waiting
 * in their queue (or an emergency at their hospital) still needs a name on the
 * card. The check-ins were loaded through the doctor's RLS context, so this
 * reveals only patients whose check-ins that context already let them see.
 */
async function summariesFor(patientIds, select = patientSummary) {
  const ids = [...new Set(patientIds)];
  const rows = ids.length ? await systemPrisma.patientProfile.findMany({ where: { id: { in: ids } }, select }) : [];
  return new Map(rows.map((r) => [r.id, r]));
}

// Sessions nobody has picked up yet, visible to doctors at the same hospital
// or in the same department.
async function unassignedWhere(db, doctorProfileId) {
  const doctor = await db.doctorProfile.findUnique({
    where: { id: doctorProfileId },
    select: { hospitals: { select: { hospitalId: true } }, departments: { select: { departmentId: true } } },
  });
  const hospitalIds = doctor.hospitals.map((h) => h.hospitalId);
  const departmentIds = doctor.departments.map((d) => d.departmentId);
  return {
    doctorId: null,
    OR: [
      { hospitalId: { in: hospitalIds } },
      { hospitalId: null, departmentId: { in: departmentIds } },
      { hospitalId: null, departmentId: null },
    ],
  };
}

export const listSessions = handle(async (req, res) => {
  const { scope, status, page, limit } = req.query;
  const doctorId = req.user.doctorProfileId;

  // Default view is the review queue: finished intakes and emergencies.
  const statusFilter = status ?? { in: ['COMPLETED', 'ESCALATED'] };

  // All of the page's queries in one transaction: one connection, one RLS context.
  const [sessions, total, queue] = await req.db.tx(async (tx) => {
    const where = scope === 'unassigned'
      ? { ...(await unassignedWhere(tx, doctorId)), status: statusFilter }
      : { doctorId, status: statusFilter };
    where.deletedAt = null;
    return Promise.all([
      tx.intakeSession.findMany({
        where,
        select: {
          id: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          structuredAiData: true,
          patientId: true,
          hospital: { select: { id: true, name: true } },
          department: { select: { id: true, name: true } },
          alerts: { where: { resolved: false }, select: { id: true, flaggedReason: true, createdAt: true } },
          _count: { select: { questions: true } },
        },
        // Oldest waiting first (verified history: newest first).
        orderBy: { updatedAt: status === 'VERIFIED' ? 'desc' : 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      tx.intakeSession.count({ where }),
      tx.intakeSession.count({
        where: { doctorId, deletedAt: null, status: { in: ['COMPLETED', 'ESCALATED'] } },
      }),
    ]);
  });

  // Emergencies jump the queue (stable sort keeps the waiting order otherwise).
  sessions.sort((a, b) => (b.status === 'ESCALATED') - (a.status === 'ESCALATED'));
  const summaries = await summariesFor(sessions.map((s) => s.patientId));
  for (const s of sessions) {
    s.patient = summaries.get(s.patientId) ?? null;
    delete s.patientId;
  }

  return res.status(200).json({
    success: true,
    data: {
      sessions,
      queue,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    },
  });
});

export const getSessionDetail = handle(async (req, res) => {
  const session = await req.db.intakeSession.findFirst({
    where: { id: req.params.id, deletedAt: null },
    include: {
      hospital: { select: { id: true, name: true, address: true, city: true } },
      department: { select: { id: true, name: true } },
      doctor: { select: { id: true, doctorId: true, fullName: true } },
      prescriptions: true,
      record: true,
      alerts: { orderBy: { createdAt: 'desc' } },
      questions: { orderBy: { questionNumber: 'asc' } },
    },
  });
  if (!session) throw notFound('Session not found');
  if (!(await doctorCanAccessSession(req.user.doctorProfileId, session))) {
    throw forbidden('Not authorized to view this session');
  }
  session.patient = (await summariesFor([session.patientId], { ...patientSummary, email: true })).get(session.patientId) ?? null;
  return res.status(200).json({ success: true, data: { session } });
});

export const claimSession = handle(async (req, res) => {
  const { id } = req.params;
  const doctorId = req.user.doctorProfileId;

  const session = await req.db.intakeSession.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, doctorId: true, hospitalId: true, departmentId: true, status: true },
  });
  if (!session) throw notFound('Session not found');
  if (session.doctorId === doctorId) throw badRequest('Already assigned to this session');
  if (session.doctorId) throw conflict('Session already assigned to another doctor');
  if (!ACTIVE_STATUSES.includes(session.status)) throw badRequest('Cannot claim this session');
  if (!(await doctorCanAccessSession(doctorId, session))) throw forbidden('Not authorized to claim this session');

  const { count } = await req.db.intakeSession.updateMany({
    where: { id, doctorId: null },
    data: { doctorId },
  });
  if (!count) throw conflict('Session already assigned to another doctor');

  await req.db.emergencyAlert.updateMany({ where: { sessionId: id, resolved: false, doctorId: null }, data: { doctorId } });
  await emitToSession(id, 'session_update', { status: session.status, claimed: true });

  return res.status(200).json({ success: true, message: 'Session claimed successfully' });
});

export const verifySession = handle(async (req, res) => {
  const { id } = req.params;
  const { diagnosis, treatment, notes, prescription } = req.body;
  const doctorId = req.user.doctorProfileId;

  const session = await req.db.intakeSession.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, doctorId: true, status: true, patientId: true, hospitalId: true },
  });
  if (!session) throw notFound('Session not found');
  if (session.doctorId !== doctorId) throw forbidden('Not authorized');
  if (session.status === 'VERIFIED') throw badRequest('Session already verified');
  if (session.status === 'PENDING') throw badRequest('The patient has not finished the intake yet');

  const now = new Date();
  const record = await req.db.tx(async (tx) => {
    const created = await tx.medicalRecord.create({
      data: {
        diagnosis: diagnosis || 'Reviewed and verified',
        treatment,
        notes,
        prescription,
        patientId: session.patientId,
        doctorId,
        hospitalId: session.hospitalId,
        sessionId: id,
      },
    });
    await tx.intakeSession.update({ where: { id }, data: { status: 'VERIFIED' } });
    // Closing the session also closes any emergency still open on it.
    await tx.emergencyAlert.updateMany({
      where: { sessionId: id, resolved: false },
      data: { resolved: true, resolvedAt: now, resolvedBy: doctorId, actionTaken: 'Resolved during consultation' },
    });
    return created;
  });

  await embedRecord(record.id);
  await emitToPatient(session.patientId, 'record_added', { recordId: record.id });
  await emitToSession(id, 'session_update', { status: 'VERIFIED' });

  return res.status(200).json({ success: true, message: 'Session verified successfully', data: { record } });
});

export const acknowledgeEmergency = handle(async (req, res) => {
  const alert = await acknowledgeAlert({
    alertId: req.params.alertId,
    doctorProfileId: req.user.doctorProfileId,
    actionTaken: req.body.actionTaken,
  });
  return res.status(200).json({ success: true, message: 'Emergency acknowledged', data: { alert } });
});

export const getAvailableDoctors = handle(async (req, res) => {
  const doctors = await assignmentService.findDoctors(req.query);
  return res.status(200).json({ success: true, data: { doctors } });
});

export const getDoctorProfile = handle(async (req, res) => {
  const profile = await req.db.doctorProfile.findUnique({
    where: { id: req.user.doctorProfileId },
    include: {
      departments: { include: { department: true } },
      hospitals: { include: { hospital: true } },
      _count: { select: { sessions: true, records: true } },
    },
  });
  if (!profile) throw notFound('Doctor profile not found');
  return res.status(200).json({ success: true, data: { doctor: profile } });
});

// ---- Patient search, history and visit logging ----------------------------
//
// A doctor's patients are those with a care relationship (DoctorPatient): a
// check-in assigned to them, a visit they recorded, a verified walk-in or an
// emergency they responded to. Row-level security enforces the same rule in
// Postgres; the checks here give clear errors and keep search to own patients.

const hasPatient = (req, patientId) =>
  req.db.doctorPatient
    .findUnique({ where: { doctorId_patientId: { doctorId: req.user.doctorProfileId, patientId } }, select: { reason: true } })
    .then(Boolean);

const notUnderCare = () =>
  forbidden("This patient isn't under your care. Ask them for their patient ID and date of birth to add them as a walk-in.");

export const searchPatients = handle(async (req, res) => {
  const { q } = req.query;
  const where = { deletedAt: null, doctors: { some: { doctorId: req.user.doctorProfileId } } };
  if (q) {
    where.OR = [
      { fullName: { contains: q, mode: 'insensitive' } },
      { patientId: { equals: q.toUpperCase() } },
      { email: { equals: q.toLowerCase() } },
    ];
  }
  const patients = await req.db.tx(async (tx) => {
    const rows = await tx.patientProfile.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 25, select: patientSummary });
    // Visit counts for these rows only (Prisma's _count would group the whole table).
    const counts = rows.length
      ? await tx.medicalRecord.groupBy({ by: ['patientId'], where: { patientId: { in: rows.map((r) => r.id) }, deletedAt: null }, _count: { _all: true } })
      : [];
    const visits = new Map(counts.map((c) => [c.patientId, c._count._all]));
    return rows.map((r) => ({ ...r, _count: { records: visits.get(r.id) ?? 0 } }));
  });
  return res.status(200).json({ success: true, data: { patients } });
});

export const getPatient = handle(async (req, res) => {
  const patient = await req.db.patientProfile.findFirst({
    where: { id: req.params.id, deletedAt: null },
    select: {
      ...patientSummary,
      email: true,
      records: {
        where: { deletedAt: null },
        orderBy: { visitDate: 'desc' },
        select: {
          id: true, visitDate: true, diagnosis: true, treatment: true, notes: true, prescription: true, sessionId: true,
          doctor: { select: { doctorId: true, fullName: true, specialization: true } },
          hospital: { select: { id: true, name: true } },
        },
      },
      sessions: {
        where: { deletedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { id: true, status: true, createdAt: true, structuredAiData: true, hospital: { select: { name: true } } },
      },
    },
  });
  if (patient) return res.status(200).json({ success: true, data: { patient, access: 'full' } });

  // Not one of their patients: visible only through a check-in waiting in the
  // doctor's queue or an emergency at their hospital (RLS decides which). Show
  // who it is, but the history stays hidden until they take the case.
  const visible = await req.db.intakeSession.findFirst({ where: { patientId: req.params.id, deletedAt: null }, select: { id: true } });
  if (!visible) throw notFound('Patient not found');
  const summary = (await summariesFor([req.params.id])).get(req.params.id);
  if (!summary) throw notFound('Patient not found');
  return res.status(200).json({ success: true, data: { patient: { ...summary, records: [], sessions: [] }, access: 'queue' } });
});

/**
 * Walk-in (e.g. at a private practice): the patient shows their patient ID and
 * date of birth. Patient IDs are sequential, so the ID alone is not enough.
 */
export const verifyWalkIn = handle(async (req, res) => {
  const { patientId, dateOfBirth } = req.body;
  const doctorId = req.user.doctorProfileId;
  const profile = await systemPrisma.patientProfile.findFirst({
    where: { patientId, deletedAt: null },
    select: { id: true, patientId: true, fullName: true, dateOfBirth: true },
  });
  // Same answer for an unknown ID and a wrong date of birth.
  if (!profile || profile.dateOfBirth.toISOString().slice(0, 10) !== dateOfBirth) {
    throw notFound('No patient matches this patient ID and date of birth');
  }
  await systemPrisma.doctorPatient.upsert({
    where: { doctorId_patientId: { doctorId, patientId: profile.id } },
    create: { doctorId, patientId: profile.id, reason: 'walk_in' },
    update: {},
  });
  return res.status(200).json({
    success: true,
    message: `${profile.fullName} added to your patients`,
    data: { patient: { id: profile.id, patientId: profile.patientId, fullName: profile.fullName } },
  });
});

export const createRecord = handle(async (req, res) => {
  const { hospitalId, diagnosis, treatment, notes, prescription, visitDate } = req.body;
  const doctorId = req.user.doctorProfileId;

  // Same answer whether or not the patient exists: nothing to learn by guessing IDs.
  if (!(await hasPatient(req, req.params.id))) throw notUnderCare();
  const patient = await req.db.patientProfile.findFirst({ where: { id: req.params.id, deletedAt: null }, select: { id: true } });
  if (!patient) throw notFound('Patient not found');

  if (hospitalId) {
    const works = await req.db.hospitalDoctor.findUnique({
      where: { hospitalId_doctorId: { hospitalId, doctorId } },
    });
    if (!works) throw forbidden('You can only log visits at hospitals you work at');
  }

  const record = await req.db.medicalRecord.create({
    data: {
      patientId: patient.id,
      doctorId,
      hospitalId,
      diagnosis,
      treatment,
      notes,
      prescription,
      ...(visitDate ? { visitDate: new Date(visitDate) } : {}),
    },
    select: { id: true, visitDate: true, diagnosis: true },
  });

  if (hospitalId) {
    await req.db.patientHospital.upsert({
      where: { patientId_hospitalId: { patientId: patient.id, hospitalId } },
      create: { patientId: patient.id, hospitalId },
      update: {},
    });
  }

  await embedRecord(record.id);
  await emitToPatient(patient.id, 'record_added', { recordId: record.id });

  return res.status(201).json({ success: true, message: 'Visit recorded', data: { record } });
});

export const askAboutPatient = handle(async (req, res) => {
  // Same answer whether or not the patient exists: nothing to learn by guessing IDs.
  if (!(await hasPatient(req, req.params.id))) throw notUnderCare();
  const patient = await req.db.patientProfile.findFirst({ where: { id: req.params.id, deletedAt: null }, select: { id: true } });
  if (!patient) throw notFound('Patient not found');
  const result = await answerAboutPatient(req.db, {
    patientId: patient.id,
    question: req.body.message,
    history: req.body.history,
    audience: 'clinician',
    requestId: req.id,
  });
  return res.status(200).json({ success: true, data: result });
});

/**
 * Every open emergency at the doctor's hospitals, whoever it is assigned to,
 * so a doctor who was offline when the live alert went out still sees it.
 * Row-level security decides what is visible (escalated check-ins at their
 * hospitals); patient names stay hidden until a doctor responds.
 */
export const listHospitalEmergencies = handle(async (req, res) => {
  const alerts = await req.db.emergencyAlert.findMany({
    // Open emergencies assigned to this doctor, or to nobody yet: one assigned to
    // a colleague is theirs alone (row-level security enforces the same).
    where: {
      resolved: false,
      deletedAt: null,
      session: { hospitalId: { not: null }, deletedAt: null, OR: [{ doctorId: req.user.doctorProfileId }, { doctorId: null }] },
    },
    orderBy: { createdAt: 'asc' },
    take: 50,
    select: {
      id: true, flaggedReason: true, createdAt: true, escalatedAt: true, doctorId: true,
      session: { select: { id: true, doctorId: true, structuredAiData: true, hospital: { select: { id: true, name: true } } } },
    },
  });
  // Doctor names come from the system context: a doctor's own context sees only their profile.
  const ids = [...new Set(alerts.map((a) => a.session.doctorId ?? a.doctorId).filter(Boolean))];
  const doctors = ids.length
    ? await systemPrisma.doctorProfile.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } })
    : [];
  const nameOf = Object.fromEntries(doctors.map((d) => [d.id, d.fullName]));
  const me = req.user.doctorProfileId;

  const emergencies = alerts.map((a) => {
    const assignedId = a.session.doctorId ?? a.doctorId;
    return {
      alertId: a.id,
      sessionId: a.session.id,
      flaggedReason: a.flaggedReason,
      chiefComplaint: a.session.structuredAiData?.chief_complaint ?? null,
      hospital: a.session.hospital,
      createdAt: a.createdAt,
      escalated: Boolean(a.escalatedAt),
      assignedTo: assignedId ? { id: assignedId, fullName: nameOf[assignedId] ?? null, isMe: assignedId === me } : null,
    };
  });
  return res.status(200).json({ success: true, data: { emergencies } });
});
