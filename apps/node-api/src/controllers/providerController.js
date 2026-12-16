import { assignmentService, ACTIVE_STATUSES } from '../services/assignmentService.js';
import { acknowledgeAlert, doctorCanAccessSession } from '../services/emergencyService.js';
import { emitToSession, emitToPatient } from '../services/realtime.js';
import { embedRecord, answerAboutPatient } from '../services/ragService.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/httpError.js';

const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

const patientSummary = { id: true, patientId: true, fullName: true, dateOfBirth: true, bloodType: true };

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
          patient: { select: patientSummary },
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
      patient: { select: { ...patientSummary, email: true } },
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

export const searchPatients = handle(async (req, res) => {
  const { q } = req.query;
  const where = { deletedAt: null };
  if (q) {
    where.OR = [
      { fullName: { contains: q, mode: 'insensitive' } },
      { patientId: { equals: q.toUpperCase() } },
      { email: { equals: q.toLowerCase() } },
    ];
  }
  const patients = await req.db.patientProfile.findMany({
    where,
    orderBy: { updatedAt: 'desc' },
    take: 25,
    select: {
      ...patientSummary,
      _count: { select: { records: true, sessions: true } },
    },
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
  if (!patient) throw notFound('Patient not found');
  return res.status(200).json({ success: true, data: { patient } });
});

export const createRecord = handle(async (req, res) => {
  const { hospitalId, diagnosis, treatment, notes, prescription, visitDate } = req.body;
  const doctorId = req.user.doctorProfileId;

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
