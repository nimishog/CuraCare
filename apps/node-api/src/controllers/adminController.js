import { systemPrisma as prisma } from '../config/prisma.js';
import env from '../config/env.js';
import { aiClient } from '../services/aiClient.js';
import { emailTransportName } from '../services/emailService.js';
import { notFound } from '../utils/httpError.js';
import { sessionCache } from '../services/sessionCache.js';
import * as adminAccess from '../services/adminAccessService.js';

// Facility management uses the system context (hospitals/departments are not
// patient data). Analytics use req.db (admin = read-only under RLS) and only
// ever return aggregates, never individual patient details.

const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

const paginate = ({ page, limit }) => ({ skip: (page - 1) * limit, take: limit });
const pageInfo = ({ page, limit }, total) => ({ page, limit, total, totalPages: Math.ceil(total / limit) });

async function requireHospital(id) {
  const hospital = await prisma.hospital.findFirst({ where: { id, deletedAt: null } });
  if (!hospital) throw notFound('Hospital not found');
  return hospital;
}

// ---- Hospitals ------------------------------------------------------------

export const createHospital = handle(async (req, res) => {
  const hospital = await prisma.hospital.create({ data: req.body });
  return res.status(201).json({ success: true, message: 'Hospital created', data: { hospital } });
});

export const listHospitals = handle(async (req, res) => {
  const { search } = req.query;
  const where = { deletedAt: null };
  if (search) {
    where.OR = [
      { name: { contains: search, mode: 'insensitive' } },
      { city: { contains: search, mode: 'insensitive' } },
    ];
  }

  const [hospitals, total] = await Promise.all([
    prisma.hospital.findMany({
      where,
      include: { _count: { select: { doctors: true, departments: true, patients: true } } },
      orderBy: { createdAt: 'desc' },
      ...paginate(req.query),
    }),
    prisma.hospital.count({ where }),
  ]);

  return res.status(200).json({ success: true, data: { hospitals, pagination: pageInfo(req.query, total) } });
});

export const getHospital = handle(async (req, res) => {
  const hospital = await prisma.hospital.findFirst({
    where: { id: req.params.id, deletedAt: null },
    include: {
      doctors: { include: { doctor: { select: { id: true, doctorId: true, fullName: true, specialization: true, isActive: true } } } },
      departments: { include: { department: true } },
      _count: { select: { patients: true, sessions: true } },
    },
  });
  if (!hospital) throw notFound('Hospital not found');
  return res.status(200).json({ success: true, data: { hospital } });
});

export const updateHospital = handle(async (req, res) => {
  await requireHospital(req.params.id);
  const hospital = await prisma.hospital.update({ where: { id: req.params.id }, data: req.body });
  return res.status(200).json({ success: true, message: 'Hospital updated', data: { hospital } });
});

export const deleteHospital = handle(async (req, res) => {
  await requireHospital(req.params.id);
  await prisma.hospital.update({ where: { id: req.params.id }, data: { deletedAt: new Date() } });
  return res.status(200).json({ success: true, message: 'Hospital deleted' });
});

// ---- Departments ----------------------------------------------------------

export const createDepartment = handle(async (req, res) => {
  const department = await prisma.department.create({ data: req.body });
  return res.status(201).json({ success: true, message: 'Department created', data: { department } });
});

export const listDepartments = handle(async (req, res) => {
  const { search } = req.query;
  const where = { deletedAt: null, ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}) };

  const [departments, total] = await Promise.all([
    prisma.department.findMany({
      where,
      include: { _count: { select: { hospitals: true, doctors: true } } },
      orderBy: { name: 'asc' },
      ...paginate(req.query),
    }),
    prisma.department.count({ where }),
  ]);

  return res.status(200).json({ success: true, data: { departments, pagination: pageInfo(req.query, total) } });
});

// ---- Links ----------------------------------------------------------------

export const linkHospitalDepartment = handle(async (req, res) => {
  const { hospitalId, departmentId } = req.params;
  await requireHospital(hospitalId);
  const link = await prisma.hospitalDepartment.create({ data: { hospitalId, departmentId } });
  return res.status(201).json({ success: true, message: 'Hospital and department linked', data: { link } });
});

export const unlinkHospitalDepartment = handle(async (req, res) => {
  const { hospitalId, departmentId } = req.params;
  await prisma.hospitalDepartment.delete({ where: { hospitalId_departmentId: { hospitalId, departmentId } } });
  return res.status(200).json({ success: true, message: 'Link removed' });
});

export const linkHospitalDoctor = handle(async (req, res) => {
  const { hospitalId, doctorId } = req.params;
  await requireHospital(hospitalId);
  const link = await prisma.hospitalDoctor.create({ data: { hospitalId, doctorId } });
  return res.status(201).json({ success: true, message: 'Doctor added to hospital', data: { link } });
});

export const unlinkHospitalDoctor = handle(async (req, res) => {
  const { hospitalId, doctorId } = req.params;
  await prisma.hospitalDoctor.delete({ where: { hospitalId_doctorId: { hospitalId, doctorId } } });
  return res.status(200).json({ success: true, message: 'Doctor removed from hospital' });
});

export const setDoctorStatus = handle(async (req, res) => {
  const doctor = await prisma.doctorProfile.update({
    where: { id: req.params.doctorId },
    data: { isActive: req.body.isActive },
    select: { id: true, doctorId: true, fullName: true, isActive: true, userId: true },
  });
  // Signed-in sessions of a deactivated doctor stop working on this instance at
  // once (on others within the session cache's few seconds).
  sessionCache.forgetUser(doctor.userId);
  const { userId, ...view } = doctor;
  return res.status(200).json({ success: true, data: { doctor: view } });
});

// ---- Doctors --------------------------------------------------------------

export const listDoctors = handle(async (req, res) => {
  const { status } = req.query;
  const where = { deletedAt: null };
  if (status === 'pending') where.isActive = false;
  if (status === 'active') where.isActive = true;

  const [doctors, total] = await Promise.all([
    prisma.doctorProfile.findMany({
      where,
      select: {
        id: true, doctorId: true, fullName: true, email: true, specialization: true, isActive: true, createdAt: true,
        hospitals: { select: { hospital: { select: { id: true, name: true } } } },
        departments: { select: { department: { select: { id: true, name: true } } } },
      },
      orderBy: { createdAt: 'desc' },
      ...paginate(req.query),
    }),
    prisma.doctorProfile.count({ where }),
  ]);
  return res.status(200).json({ success: true, data: { doctors, pagination: pageInfo(req.query, total) } });
});

// ---- Analytics (aggregated, no PII) -----------------------------------------

const num = (v) => Number(v ?? 0);

export const analyticsOverview = handle(async (req, res) => {
  const days = 14;
  const data = await req.db.tx(async (tx) => {
    const [totals] = await tx.$queryRaw`
      SELECT
        (SELECT COUNT(*) FROM "PatientProfile" WHERE "deletedAt" IS NULL)                          AS patients,
        (SELECT COUNT(*) FROM "DoctorProfile" WHERE "deletedAt" IS NULL AND "isActive")             AS doctors,
        (SELECT COUNT(*) FROM "DoctorProfile" WHERE "deletedAt" IS NULL AND NOT "isActive")         AS "pendingDoctors",
        (SELECT COUNT(*) FROM "Hospital" WHERE "deletedAt" IS NULL)                                 AS hospitals,
        (SELECT COUNT(*) FROM "MedicalRecord" WHERE "deletedAt" IS NULL)                            AS records,
        (SELECT COUNT(*) FROM "IntakeSession" WHERE "deletedAt" IS NULL)                            AS sessions,
        (SELECT COUNT(*) FROM "EmergencyAlert" WHERE "deletedAt" IS NULL)                           AS emergencies,
        (SELECT COUNT(*) FROM "EmergencyAlert" WHERE "deletedAt" IS NULL AND NOT "resolved")        AS "openEmergencies"`;

    const byStatus = await tx.$queryRaw`
      SELECT "status"::text AS status, COUNT(*) AS count FROM "IntakeSession"
      WHERE "deletedAt" IS NULL GROUP BY 1`;

    const daily = await tx.$queryRaw`
      SELECT to_char(d, 'YYYY-MM-DD') AS day,
             COALESCE(s.count, 0) AS sessions,
             COALESCE(e.count, 0) AS emergencies
      FROM generate_series(date_trunc('day', NOW()) - make_interval(days => ${days - 1}), date_trunc('day', NOW()), '1 day') d
      LEFT JOIN (SELECT date_trunc('day', "createdAt") AS day, COUNT(*) AS count FROM "IntakeSession"
                 WHERE "deletedAt" IS NULL GROUP BY 1) s ON s.day = d
      LEFT JOIN (SELECT date_trunc('day', "createdAt") AS day, COUNT(*) AS count FROM "EmergencyAlert"
                 WHERE "deletedAt" IS NULL GROUP BY 1) e ON e.day = d
      ORDER BY d`;

    const specialties = await tx.$queryRaw`
      SELECT COALESCE(NULLIF("structuredAiData"->>'suggested_specialty', ''), 'Unspecified') AS specialty, COUNT(*) AS count
      FROM "IntakeSession" WHERE "deletedAt" IS NULL AND "status" <> 'PENDING'
      GROUP BY 1 ORDER BY 2 DESC LIMIT 8`;

    return { totals, byStatus, daily, specialties };
  });

  return res.status(200).json({
    success: true,
    data: {
      totals: Object.fromEntries(Object.entries(data.totals).map(([k, v]) => [k, num(v)])),
      sessionsByStatus: Object.fromEntries(data.byStatus.map((r) => [r.status, num(r.count)])),
      daily: data.daily.map((r) => ({ day: r.day, sessions: num(r.sessions), emergencies: num(r.emergencies) })),
      topSpecialties: data.specialties.map((r) => ({ specialty: r.specialty, count: num(r.count) })),
    },
  });
});

export const facilityMetrics = handle(async (req, res) => {
  const rows = await req.db.tx((tx) => tx.$queryRaw`
    SELECT h."id", h."name", h."city",
      (SELECT COUNT(*) FROM "HospitalDoctor" hd JOIN "DoctorProfile" dp ON dp."id" = hd."doctorId"
         WHERE hd."hospitalId" = h."id" AND dp."isActive")                                         AS doctors,
      (SELECT COUNT(*) FROM "HospitalDepartment" hdp WHERE hdp."hospitalId" = h."id")             AS departments,
      (SELECT COUNT(*) FROM "IntakeSession" s WHERE s."hospitalId" = h."id" AND s."deletedAt" IS NULL
         AND s."status" IN ('COMPLETED', 'ESCALATED'))                                             AS queue,
      (SELECT COUNT(*) FROM "EmergencyAlert" a JOIN "IntakeSession" s ON s."id" = a."sessionId"
         WHERE s."hospitalId" = h."id" AND NOT a."resolved" AND a."deletedAt" IS NULL)            AS "openEmergencies",
      (SELECT COUNT(*) FROM "MedicalRecord" r WHERE r."hospitalId" = h."id" AND r."deletedAt" IS NULL
         AND r."createdAt" > NOW() - INTERVAL '30 days')                                           AS "visits30d",
      (SELECT ROUND(AVG(EXTRACT(EPOCH FROM (r."createdAt" - s."createdAt")) / 60)::numeric, 1)
         FROM "MedicalRecord" r JOIN "IntakeSession" s ON s."id" = r."sessionId"
         WHERE s."hospitalId" = h."id" AND r."createdAt" > NOW() - INTERVAL '30 days')             AS "avgReviewMinutes"
    FROM "Hospital" h WHERE h."deletedAt" IS NULL ORDER BY h."name"`);

  const facilities = rows.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    doctors: num(r.doctors),
    departments: num(r.departments),
    queue: num(r.queue),
    openEmergencies: num(r.openEmergencies),
    visits30d: num(r.visits30d),
    avgReviewMinutes: r.avgReviewMinutes === null ? null : Number(r.avgReviewMinutes),
  }));
  return res.status(200).json({ success: true, data: { facilities } });
});

export const systemHealth = handle(async (req, res) => {
  const started = Date.now();
  let database = 'ok';
  try {
    await prisma.wsConnection.count();
  } catch {
    database = 'error';
  }
  const dbLatencyMs = Date.now() - started;

  const ai = await aiClient.healthCheck();
  const liveConnections = await prisma.wsConnection.count({ where: { expiresAt: { gt: new Date() } } });

  return res.status(200).json({
    success: true,
    data: {
      api: { status: 'ok', runtime: env.isLambda ? 'aws-lambda' : 'node', region: process.env.AWS_REGION ?? 'local' },
      database: { status: database, latencyMs: dbLatencyMs },
      ai: { status: ai.status === 'healthy' ? 'ok' : 'error', models: ai.models },
      email: { transport: emailTransportName() },
      realtime: { liveConnections },
      checkedAt: new Date().toISOString(),
    },
  });
});

// ---- Hospital admins --------------------------------------------------------

export const createHospitalAdmin = handle(async (req, res) => {
  const { createWithLoginId } = await import('../utils/idGenerator.js');
  const hospital = await requireHospital(req.params.id);
  const { email, fullName } = req.body;

  const conflictError = () => Object.assign(new Error('An account with this email already exists'), { status: 409 });
  if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) throw conflictError();

  // No password yet: the new admin sets their own with "Forgot password".
  try {
    const user = await createWithLoginId('H', (loginId) =>
      prisma.user.create({
        data: {
          loginId, role: 'HOSPITAL_ADMIN', email, emailVerified: true,
          hospitalAdminProfile: { create: { hospitalId: hospital.id, fullName, email } },
        },
      }),
    );
    return res.status(201).json({
      success: true,
      message: `Created. ${fullName} can now use "Forgot password" on the hospital panel to set a password.`,
      data: { loginId: user.loginId, email, hospital: { id: hospital.id, name: hospital.name } },
    });
  } catch (err) {
    if (err?.code === 'P2002') throw conflictError();
    throw err;
  }
});

export const listHospitalAdmins = handle(async (req, res) => {
  const admins = await prisma.hospitalAdminProfile.findMany({
    orderBy: { createdAt: 'desc' },
    select: { id: true, fullName: true, email: true, createdAt: true, hospital: { select: { id: true, name: true } }, user: { select: { loginId: true } } },
  });
  return res.status(200).json({ success: true, data: { admins } });
});

// ---- Platform admins ----------------------------------------------------------

export const listAccessRequests = handle(async (req, res) => {
  const requests = await adminAccess.listRequests(req.query.status);
  return res.status(200).json({ success: true, data: { requests } });
});

export const approveAccessRequest = handle(async (req, res) => {
  const result = await adminAccess.approveRequest(req.params.id, req.user);
  return res.status(200).json({
    success: true,
    message: `Approved. ${result.email} is admin ${result.loginId}; they set their password with "Forgot password?" on the admin portal.`,
    data: result,
  });
});

export const rejectAccessRequest = handle(async (req, res) => {
  const result = await adminAccess.rejectRequest(req.params.id, req.user, req.body.note);
  return res.status(200).json({ success: true, message: 'Request rejected', data: result });
});

export const listAdmins = handle(async (req, res) => {
  const admins = await adminAccess.listAdmins();
  return res.status(200).json({ success: true, data: { admins, me: req.user.id } });
});

export const setAdminStatus = handle(async (req, res) => {
  const result = await adminAccess.setAdminActive(req.params.id, req.user, req.body.isActive);
  return res.status(200).json({ success: true, message: result.isActive ? 'Admin access restored' : 'Admin access revoked', data: result });
});
