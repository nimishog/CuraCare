// Hospital panel: one hospital's operations. Queries run in the hospital admin's
// RLS context (role hospital_admin, app.hospital_id), which only exposes rows of
// their own hospital and never patient identities.
import { systemPrisma } from '../config/prisma.js';
import { badRequest, notFound } from '../utils/httpError.js';
import { ACTIVE_STATUSES } from '../services/assignmentService.js';
import { assignEmergencyDoctor, closeEmergency } from '../services/emergencyService.js';

const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const num = (v) => Number(v ?? 0);

export const overview = handle(async (req, res) => {
  const hospitalId = req.user.hospitalId;

  // Counts only, for the signed-in admin's own hospital (hospitalId comes from
  // their profile, never from the request), so they run in the system context:
  // under row-level security every counted row was checked against all policies,
  // which made this the costliest query in load tests (42% of database time).
  const data = await systemPrisma.tx(async (tx) => {
    const hospital = await tx.hospital.findUnique({ where: { id: hospitalId }, select: { id: true, name: true, address: true, city: true } });
    const [t] = await tx.$queryRaw`
      SELECT
        (SELECT COUNT(*) FROM "HospitalDoctor" hd JOIN "DoctorProfile" d ON d."id" = hd."doctorId"
           WHERE hd."hospitalId" = ${hospitalId} AND d."isActive")                                     AS doctors,
        (SELECT COUNT(*) FROM "HospitalDoctor" hd JOIN "DoctorProfile" d ON d."id" = hd."doctorId"
           WHERE hd."hospitalId" = ${hospitalId} AND NOT d."isActive")                                 AS "pendingDoctors",
        (SELECT COUNT(*) FROM "HospitalDepartment" WHERE "hospitalId" = ${hospitalId})              AS departments,
        (SELECT COUNT(*) FROM "IntakeSession" WHERE "hospitalId" = ${hospitalId} AND "deletedAt" IS NULL
           AND "status" = 'PENDING')                                                                   AS "inProgress",
        (SELECT COUNT(*) FROM "IntakeSession" WHERE "hospitalId" = ${hospitalId} AND "deletedAt" IS NULL
           AND "status" IN ('COMPLETED', 'ESCALATED'))                                                 AS queue,
        (SELECT COUNT(*) FROM "IntakeSession" WHERE "hospitalId" = ${hospitalId} AND "deletedAt" IS NULL
           AND "doctorId" IS NULL AND "status" IN ('COMPLETED', 'ESCALATED'))                          AS unassigned,
        (SELECT COUNT(*) FROM "EmergencyAlert" a JOIN "IntakeSession" s ON s."id" = a."sessionId"
           WHERE s."hospitalId" = ${hospitalId} AND NOT a."resolved" AND a."deletedAt" IS NULL)      AS "openEmergencies",
        (SELECT COUNT(*) FROM "MedicalRecord" WHERE "hospitalId" = ${hospitalId} AND "deletedAt" IS NULL
           AND "createdAt" > NOW() - INTERVAL '30 days')                                               AS "visits30d",
        (SELECT ROUND(AVG(EXTRACT(EPOCH FROM (r."createdAt" - s."createdAt")) / 60)::numeric, 1)
           FROM "MedicalRecord" r JOIN "IntakeSession" s ON s."id" = r."sessionId"
           WHERE s."hospitalId" = ${hospitalId} AND r."createdAt" > NOW() - INTERVAL '30 days')        AS "avgReviewMinutes"`;

    const daily = await tx.$queryRaw`
      SELECT to_char(d, 'YYYY-MM-DD') AS day, COALESCE(s.count, 0) AS sessions, COALESCE(e.count, 0) AS emergencies
      FROM generate_series(date_trunc('day', NOW()) - INTERVAL '13 days', date_trunc('day', NOW()), '1 day') d
      LEFT JOIN (SELECT date_trunc('day', "createdAt") AS day, COUNT(*) AS count FROM "IntakeSession"
                 WHERE "hospitalId" = ${hospitalId} AND "deletedAt" IS NULL GROUP BY 1) s ON s.day = d
      LEFT JOIN (SELECT date_trunc('day', a."createdAt") AS day, COUNT(*) AS count FROM "EmergencyAlert" a
                 JOIN "IntakeSession" ss ON ss."id" = a."sessionId"
                 WHERE ss."hospitalId" = ${hospitalId} AND a."deletedAt" IS NULL GROUP BY 1) e ON e.day = d
      ORDER BY d`;

    const departments = await tx.$queryRaw`
      SELECT dep."name" AS department, COUNT(*) AS count FROM "IntakeSession" s
      JOIN "Department" dep ON dep."id" = s."departmentId"
      WHERE s."hospitalId" = ${hospitalId} AND s."deletedAt" IS NULL AND s."createdAt" > NOW() - INTERVAL '30 days'
      GROUP BY 1 ORDER BY 2 DESC LIMIT 8`;
    return { hospital, t, daily, departments };
  });

  return res.status(200).json({
    success: true,
    data: {
      hospital: data.hospital,
      totals: Object.fromEntries(Object.entries(data.t).map(([k, v]) => [k, k === 'avgReviewMinutes' ? (v === null ? null : Number(v)) : num(v)])),
      daily: data.daily.map((r) => ({ day: r.day, sessions: num(r.sessions), emergencies: num(r.emergencies) })),
      departmentDemand: data.departments.map((r) => ({ department: r.department, count: num(r.count) })),
    },
  });
});

export const emergencies = handle(async (req, res) => {
  const alerts = await req.db.emergencyAlert.findMany({
    where: {
      deletedAt: null,
      session: { hospitalId: req.user.hospitalId },
      OR: [{ resolved: false }, { createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } }],
    },
    orderBy: [{ resolved: 'asc' }, { createdAt: 'desc' }],
    take: 100,
    select: {
      id: true, flaggedReason: true, resolved: true, createdAt: true, acknowledgedAt: true, escalatedAt: true, actionTaken: true,
      doctor: { select: { id: true, doctorId: true, fullName: true } },
      session: { select: { status: true, department: { select: { name: true } }, doctor: { select: { id: true, fullName: true } } } },
    },
  });
  return res.status(200).json({ success: true, data: { alerts } });
});

export const doctors = handle(async (req, res) => {
  const hospitalId = req.user.hospitalId;
  const links = await req.db.hospitalDoctor.findMany({
    where: { hospitalId },
    orderBy: { createdAt: 'desc' },
    select: {
      createdAt: true,
      doctor: {
        select: {
          id: true, doctorId: true, fullName: true, email: true, specialization: true, isActive: true,
          departments: { select: { department: { select: { id: true, name: true } } } },
          // RLS (hospital_read) limits this count to sessions at this hospital
          _count: { select: { sessions: { where: { status: { in: ACTIVE_STATUSES }, deletedAt: null } } } },
        },
      },
    },
  });
  const list = links.map(({ doctor, createdAt }) => ({
    ...doctor,
    departments: doctor.departments.map((d) => d.department),
    load: doctor._count.sessions,
    _count: undefined,
    joinedAt: createdAt,
  }));
  return res.status(200).json({ success: true, data: { doctors: list } });
});

async function requireOwnDoctor(req) {
  const link = await req.db.hospitalDoctor.findUnique({
    where: { hospitalId_doctorId: { hospitalId: req.user.hospitalId, doctorId: req.params.doctorId } },
    include: { doctor: true },
  });
  if (!link) throw notFound('Doctor not found at this hospital');
  return link;
}

export const approveDoctor = handle(async (req, res) => {
  const { doctor } = await requireOwnDoctor(req);
  if (doctor.isActive) throw badRequest('Doctor is already active');
  await req.db.doctorProfile.update({ where: { id: doctor.id }, data: { isActive: true } });
  return res.status(200).json({ success: true, message: `${doctor.fullName} approved` });
});

// Removes the doctor from this hospital only (their account and other hospitals are unaffected).
export const removeDoctor = handle(async (req, res) => {
  const { doctor } = await requireOwnDoctor(req);
  await req.db.hospitalDoctor.delete({
    where: { hospitalId_doctorId: { hospitalId: req.user.hospitalId, doctorId: doctor.id } },
  });
  return res.status(200).json({ success: true, message: `${doctor.fullName} removed from this hospital` });
});

export const departments = handle(async (req, res) => {
  const hospitalId = req.user.hospitalId;
  const all = await req.db.department.findMany({
    where: { deletedAt: null },
    orderBy: { name: 'asc' },
    select: {
      id: true, name: true, description: true,
      hospitals: { where: { hospitalId }, select: { id: true } },
      doctors: { where: { doctor: { hospitals: { some: { hospitalId } }, isActive: true } }, select: { id: true } },
    },
  });
  return res.status(200).json({
    success: true,
    data: {
      departments: all.map((d) => ({ id: d.id, name: d.name, description: d.description, offered: d.hospitals.length > 0, doctors: d.doctors.length })),
    },
  });
});

export const addDepartment = handle(async (req, res) => {
  const { departmentId } = req.params;
  const dept = await req.db.department.findFirst({ where: { id: departmentId, deletedAt: null } });
  if (!dept) throw notFound('Department not found');
  await req.db.hospitalDepartment.upsert({
    where: { hospitalId_departmentId: { hospitalId: req.user.hospitalId, departmentId } },
    create: { hospitalId: req.user.hospitalId, departmentId },
    update: {},
  });
  return res.status(200).json({ success: true, message: `${dept.name} is now offered` });
});

export const removeDepartment = handle(async (req, res) => {
  const { departmentId } = req.params;
  const { count } = await req.db.hospitalDepartment.deleteMany({ where: { hospitalId: req.user.hospitalId, departmentId } });
  if (!count) throw notFound('Department is not offered at this hospital');
  return res.status(200).json({ success: true, message: 'Department removed' });
});

// The alert must be visible through the hospital admin's own RLS view first.
async function ensureVisible(req) {
  const visible = await req.db.emergencyAlert.findFirst({
    where: { id: req.params.alertId, session: { hospitalId: req.user.hospitalId } },
    select: { id: true },
  });
  if (!visible) throw notFound('Emergency not found at this hospital');
}

export const assignEmergency = handle(async (req, res) => {
  await ensureVisible(req);
  const { doctor } = await assignEmergencyDoctor({ alertId: req.params.alertId, hospitalId: req.user.hospitalId, doctorProfileId: req.body.doctorId });
  return res.status(200).json({ success: true, message: `Assigned to Dr. ${doctor.fullName}. They have been alerted.` });
});

export const resolveEmergency = handle(async (req, res) => {
  await ensureVisible(req);
  const alert = await closeEmergency({ alertId: req.params.alertId, hospitalId: req.user.hospitalId, actionTaken: req.body.actionTaken, actorUserId: req.user.id });
  return res.status(200).json({ success: true, message: 'Emergency closed', data: { alert } });
});
