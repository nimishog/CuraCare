// The patient portal's busiest pages are read by one SQL function together with
// the sign-in check (app_patient_page), and other routes reuse recent session
// lookups (sessionCache). These tests pin both to the behaviour of the plain
// Prisma + middleware path they replace.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApi } from './support/helpers.js';

let t;
let facility;
let patient;
let doctor;
let sessionCache;

before(async () => {
  t = await startTestApi();
  ({ sessionCache } = await import('../src/services/sessionCache.js'));
  const admin = await t.createAdmin();
  facility = await t.createFacility(admin.token);
  doctor = await t.registerDoctor({ hospitalId: facility.hospital.id, departmentId: facility.department.id, name: 'Dr Pages' });
  patient = await t.registerPatient({ name: 'Page Patient' });

  // A check-in with AI data, assigned to the doctor, and a visit with a prescription.
  const s = await t.api('/api/citizen/sessions', {
    method: 'POST', token: patient.token, body: { hospitalId: facility.hospital.id, departmentId: facility.department.id },
  });
  await t.api(`/api/citizen/sessions/${s.data.session.id}/answer`, {
    method: 'POST', token: patient.token, body: { answer: 'Headache since morning', questionNumber: 1 },
  });
  const r = await t.api(`/api/provider/patients/${(await profile()).id}/records`, {
    method: 'POST',
    token: doctor.token,
    body: { hospitalId: facility.hospital.id, diagnosis: 'Migraine', notes: 'Rest', prescription: [{ medicine: 'Paracetamol 500mg', timing: 'Twice a day' }] },
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  // A check-in with no hospital, department or doctor (the nulls in the page).
  await t.api('/api/citizen/sessions', { method: 'POST', token: patient.token, body: {} });
});

after(async () => { await t.close(); });

const profile = () => t.prisma.systemPrisma.patientProfile.findUnique({ where: { email: patient.email } });

/** The pages as the previous Prisma implementation built them, under the patient's RLS context. */
async function expectedPages() {
  const p = await profile();
  const db = t.prisma.scopedPrisma({ role: 'patient', userId: p.userId, patientId: p.id });
  const sessionRelations = {
    hospital: { select: { name: true } },
    department: { select: { name: true } },
    doctor: { select: { fullName: true } },
  };
  const [prof, records, historySessions, sessions] = await Promise.all([
    db.patientProfile.findUnique({
      where: { id: p.id },
      select: { patientId: true, fullName: true, email: true, dateOfBirth: true, bloodType: true, createdAt: true },
    }),
    db.medicalRecord.findMany({
      where: { patientId: p.id, deletedAt: null },
      orderBy: { visitDate: 'desc' },
      select: {
        id: true, visitDate: true, diagnosis: true, treatment: true, notes: true, prescription: true,
        doctor: { select: { fullName: true, specialization: true } },
        hospital: { select: { name: true, city: true } },
      },
    }),
    db.intakeSession.findMany({
      where: { patientId: p.id, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, status: true, createdAt: true, structuredAiData: true, ...sessionRelations },
    }),
    db.intakeSession.findMany({
      where: { patientId: p.id, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, status: true, createdAt: true, ...sessionRelations },
    }),
  ]);
  const json = (v) => JSON.parse(JSON.stringify(v));
  return {
    history: json({
      profile: prof,
      records,
      sessions: historySessions.map(({ structuredAiData, ...s }) => ({
        ...s,
        chiefComplaint: structuredAiData?.chief_complaint ?? null,
        summary: structuredAiData?.clinical_summary ?? null,
      })),
    }),
    sessions: json({ sessions }),
  };
}

describe('patient pages in one statement', () => {
  test('history matches the Prisma implementation field for field', async () => {
    const r = await t.api('/api/citizen/history', { token: patient.token });
    assert.equal(r.status, 200);
    const expected = await expectedPages();
    assert.deepEqual(r.data, expected.history);
    // The fixture covers what's easy to get wrong in SQL: nulls, JSON, dates.
    assert.equal(r.data.sessions.length, 2);
    assert.ok(r.data.sessions.some((s) => s.hospital === null && s.doctor === null));
    assert.ok(r.data.sessions.some((s) => typeof s.chiefComplaint === 'string'));
    assert.equal(r.data.records[0].prescription[0].medicine, 'Paracetamol 500mg');
    assert.match(r.data.profile.dateOfBirth, /^1990-05-17T00:00:00\.000Z$/);
  });

  test('check-ins match the Prisma implementation, newest first', async () => {
    const r = await t.api('/api/citizen/sessions', { token: patient.token });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data, (await expectedPages()).sessions);
    assert.equal(r.data.sessions[0].hospital, null, 'the newest (no hospital) comes first');
  });

  test('a new patient gets empty lists', async () => {
    const p = await t.registerPatient();
    const h = await t.api('/api/citizen/history', { token: p.token });
    assert.deepEqual([h.data.records, h.data.sessions], [[], []]);
    assert.deepEqual((await t.api('/api/citizen/sessions', { token: p.token })).data, { sessions: [] });
  });

  test('answers like the sign-in middleware: 401, 403, approval pending', async () => {
    for (const path of ['/api/citizen/history', '/api/citizen/sessions']) {
      assert.equal((await t.api(path)).status, 401, `${path} without a token`);
      assert.equal((await t.api(path, { token: 'cc_not-a-real-token' })).status, 401);
      assert.equal((await t.api(path, { token: 'not-even-our-format' })).status, 401);
      const asDoctor = await t.api(path, { token: doctor.token });
      assert.equal(asDoctor.status, 403);
      assert.match(asDoctor.json.message, /Forbidden/);
    }
    const pending = await t.registerDoctor({ approve: false });
    const r = await t.api('/api/citizen/history', { token: pending.token });
    assert.equal(r.status, 403);
    assert.match(r.json.message, /awaiting administrator approval/);
  });

  test('expired sessions are rejected', async () => {
    const p = await t.registerPatient();
    await t.prisma.systemPrisma.authSession.updateMany({
      where: { user: { patientProfile: { email: p.email } } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    assert.equal((await t.api('/api/citizen/history', { token: p.token })).status, 401);
  });

  test("the function restores the caller's RLS context and never reads for an invalid token", async () => {
    const rows = await t.prisma.basePrisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.role', 'admin', true)`;
      return tx.$queryRaw`
        SELECT (SELECT COUNT(*) FROM app_patient_page('no-such-hash', 'history'))::int AS found,
               current_setting('app.role', true) AS role_after`;
    });
    assert.deepEqual(rows[0], { found: 0, role_after: 'admin' });
  });

  test('an unknown page is an error, not an empty page', async () => {
    const { createHash } = await import('node:crypto');
    const hash = createHash('sha256').update(patient.token).digest('hex');
    await assert.rejects(t.prisma.basePrisma.$queryRaw`SELECT * FROM app_patient_page(${hash}, 'records')`, /unknown page/);
  });
});

describe('session cache', () => {
  test('a repeated request reuses the lookup; signing out forgets it at once', async () => {
    sessionCache.configure({ ttlSeconds: 10 });
    const doc = await t.registerDoctor();
    assert.equal((await t.api('/api/auth/me', { token: doc.token })).status, 200);
    assert.equal(sessionCache.size, 1);

    // Proof the second request is served from the cache: the row is gone, yet it works.
    await t.prisma.systemPrisma.authSession.deleteMany({ where: { user: { email: doc.email } } });
    assert.equal((await t.api('/api/auth/me', { token: doc.token })).status, 200, 'cached for up to 10 s');

    const second = await t.login(doc.email, doc.password);
    assert.equal((await t.api('/api/auth/me', { token: second })).status, 200);
    await t.api('/api/auth/logout', { method: 'POST', token: second });
    assert.equal((await t.api('/api/auth/me', { token: second })).status, 401, 'sign-out is immediate here');
  });

  test('an entry lasts only its lifetime', async () => {
    sessionCache.configure({ ttlSeconds: 0.2 });
    const doc = await t.registerDoctor();
    assert.equal((await t.api('/api/auth/me', { token: doc.token })).status, 200);
    await t.prisma.systemPrisma.authSession.deleteMany({ where: { user: { email: doc.email } } });
    await new Promise((r) => setTimeout(r, 250));
    assert.equal((await t.api('/api/auth/me', { token: doc.token })).status, 401);
  });

  test('password reset and deactivation forget every session of the account', async () => {
    sessionCache.configure({ ttlSeconds: 10 });
    const admin = await t.createAdmin();
    const doc = await t.registerDoctor();
    assert.equal((await t.api('/api/auth/me', { token: doc.token })).status, 200);
    await t.api(`/api/admin/doctors/${doc.profile.id}/status`, { method: 'PATCH', token: admin.token, body: { isActive: false } });
    assert.equal((await t.api('/api/auth/me', { token: doc.token })).status, 403, 'deactivated: awaiting approval');

    const other = await t.registerDoctor();
    assert.equal((await t.api('/api/auth/me', { token: other.token })).status, 200);
    await t.api('/api/auth/password/forgot', { method: 'POST', body: { email: other.email } });
    await t.api('/api/auth/password/reset', { method: 'POST', body: { email: other.email, otpCode: t.otp(other.email), newPassword: 'NewPassw0rd' } });
    assert.equal((await t.api('/api/auth/me', { token: other.token })).status, 401);
  });

  test('doctors awaiting approval are never cached', async () => {
    sessionCache.configure({ ttlSeconds: 10 });
    const pending = await t.registerDoctor({ approve: false });
    assert.equal((await t.api('/api/auth/me', { token: pending.token })).status, 403);
    assert.equal(sessionCache.size, 0);
    await t.prisma.systemPrisma.doctorProfile.update({ where: { email: pending.email }, data: { isActive: true } });
    assert.equal((await t.api('/api/auth/me', { token: pending.token })).status, 200, 'approval applies at once');
  });

  test('the oldest entry makes room when the cache is full, and 0 turns it off', async () => {
    sessionCache.configure({ ttlSeconds: 10, max: 2 });
    const docs = [await t.registerDoctor(), await t.registerDoctor(), await t.registerDoctor()];
    for (const d of docs) await t.api('/api/auth/me', { token: d.token });
    assert.equal(sessionCache.size, 2);

    sessionCache.configure({ ttlSeconds: 0, max: 5000 });
    await t.api('/api/auth/me', { token: docs[0].token });
    assert.equal(sessionCache.size, 0);
    sessionCache.configure({ ttlSeconds: 10 });
  });
});
