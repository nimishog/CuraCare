// Doctors see only their patients: a check-in assigned to them, a visit they
// recorded, a verified walk-in or an emergency they responded to. Checked
// through the API and directly in Postgres (row-level security).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { startTestApi } from './support/helpers.js';

let t;
let db;
let home; // hospital with docA and docB
let away; // another hospital with docOut
let docA;
let docB;
let docOut;

before(async () => {
  t = await startTestApi();
  db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const admin = await t.createAdmin();
  home = await t.createFacility(admin.token);
  away = await t.createFacility(admin.token);
  docA = await t.registerDoctor({ hospitalId: home.hospital.id, departmentId: home.department.id, name: 'Home A' });
  docB = await t.registerDoctor({ hospitalId: home.hospital.id, departmentId: home.department.id, name: 'Home B' });
  docOut = await t.registerDoctor({ hospitalId: away.hospital.id, departmentId: away.department.id, name: 'Away Doc' });
});

after(async () => {
  await db.end();
  await t.close();
});

const sys = () => t.prisma.systemPrisma;
const byProfile = (id) => [docA, docB, docOut].find((d) => d.profile.id === id);

/** Registers a patient and starts a check-in at `facility`; returns { patient, session, assigned }. */
async function checkIn(facility, name) {
  const patient = await t.registerPatient({ name });
  const s = await t.api('/api/citizen/sessions', {
    method: 'POST', token: patient.token, body: { hospitalId: facility.hospital.id, departmentId: facility.department.id },
  });
  assert.equal(s.status, 201, JSON.stringify(s.json));
  const row = await sys().intakeSession.findUnique({ where: { id: s.data.session.id } });
  return { patient, session: s.data.session, assigned: byProfile(row.doctorId), profileId: row.patientId };
}

const walkIn = (doctor, patient, dateOfBirth = '1990-05-17') =>
  t.api('/api/provider/patients/walk-in', { method: 'POST', token: doctor.token, body: { patientId: patient.user.P_ID, dateOfBirth } });

const logVisit = (doctor, profileId, hospitalId, diagnosis) =>
  t.api(`/api/provider/patients/${profileId}/records`, { method: 'POST', token: doctor.token, body: { hospitalId, diagnosis } });

describe('API: a doctor sees only their own patients', () => {
  test('an unrelated doctor cannot find, open, record for or ask about a patient', async () => {
    const { patient, profileId } = await checkIn(home, 'Private Person');

    const search = await t.api(`/api/provider/patients?q=${patient.user.P_ID}`, { token: docOut.token });
    assert.equal(search.data.patients.length, 0);
    const byName = await t.api('/api/provider/patients?q=Private', { token: docOut.token });
    assert.ok(!byName.data.patients.some((p) => p.id === profileId));

    assert.equal((await t.api(`/api/provider/patients/${profileId}`, { token: docOut.token })).status, 404);
    assert.equal((await logVisit(docOut, profileId, away.hospital.id, 'x')).status, 403);
    const ask = await t.api(`/api/provider/patients/${profileId}/ask`, { method: 'POST', token: docOut.token, body: { message: 'History?' } });
    assert.equal(ask.status, 403);
    const ghost = await logVisit(docOut, '00000000-0000-4000-8000-000000000000', away.hospital.id, 'x');
    assert.equal(ghost.status, 403, 'same answer for a patient that does not exist');
  });

  test('the doctor a check-in is assigned to sees the full history, including other doctors\' visits', async () => {
    const { patient, profileId, assigned } = await checkIn(home, 'Shared History');
    assert.ok(assigned, 'auto-assigned');

    // Another doctor treats the same patient elsewhere (walk-in at their practice).
    assert.equal((await walkIn(docOut, patient)).status, 200);
    assert.equal((await logVisit(docOut, profileId, away.hospital.id, 'Sprained ankle')).status, 201);

    const r = await t.api(`/api/provider/patients/${profileId}`, { token: assigned.token });
    assert.equal(r.status, 200);
    assert.equal(r.data.access, 'full');
    assert.deepEqual(r.data.patient.records.map((x) => x.diagnosis), ['Sprained ankle']);
    const search = await t.api(`/api/provider/patients?q=${patient.user.P_ID}`, { token: assigned.token });
    assert.equal(search.data.patients.length, 1);
  });

  test('a waiting check-in in the shared queue shows the patient, but not the history until the doctor takes the case', async () => {
    const { patient, session, profileId, assigned } = await checkIn(home, 'Queue Person');
    // An older visit elsewhere, which the queue must not reveal.
    await walkIn(docOut, patient);
    await logVisit(docOut, profileId, away.hospital.id, 'Old visit');
    // Put the check-in back in the unassigned queue (as if nobody was available).
    await sys().intakeSession.update({ where: { id: session.id }, data: { doctorId: null } });
    await sys().doctorPatient.deleteMany({ where: { patientId: profileId, doctorId: { in: [docA.profile.id, docB.profile.id] } } });
    const colleague = assigned === docA ? docB : docA;

    const queue = await t.api('/api/provider/sessions?scope=unassigned&status=PENDING', { token: colleague.token });
    const queued = queue.data.sessions.find((s) => s.id === session.id);
    assert.ok(queued, 'visible in the shared queue');
    assert.equal(queued.patient.fullName, 'Queue Person', 'the queue card still shows who it is');
    const detail = await t.api(`/api/provider/sessions/${session.id}`, { token: colleague.token });
    assert.equal(detail.data.session.patient.fullName, 'Queue Person');
    const before = await t.api(`/api/provider/patients/${profileId}`, { token: colleague.token });
    assert.equal(before.status, 200);
    assert.equal(before.data.access, 'queue');
    assert.equal(before.data.patient.fullName, 'Queue Person');
    assert.deepEqual(before.data.patient.records, [], 'history hidden');
    assert.equal((await logVisit(colleague, profileId, home.hospital.id, 'x')).status, 403);
    assert.equal((await t.api(`/api/provider/patients/${profileId}`, { token: docOut.token })).data.access, 'full', 'docOut has their walk-in');

    // Taking the case (claim) grants access, through the database trigger.
    assert.equal((await t.api(`/api/provider/sessions/${session.id}/claim`, { method: 'POST', token: colleague.token })).status, 200);
    const after = await t.api(`/api/provider/patients/${profileId}`, { token: colleague.token });
    assert.equal(after.data.access, 'full');
    assert.deepEqual(after.data.patient.records.map((x) => x.diagnosis), ['Old visit']);
    const link = await sys().doctorPatient.findUnique({ where: { doctorId_patientId: { doctorId: colleague.profile.id, patientId: profileId } } });
    assert.equal(link.reason, 'session');
  });

  test('a walk-in needs the right patient ID and date of birth', async () => {
    const patient = await t.registerPatient({ name: 'Walk In', dob: '1985-02-03' });
    const wrongDob = await walkIn(docOut, patient, '1985-02-04');
    const unknown = await t.api('/api/provider/patients/walk-in', { method: 'POST', token: docOut.token, body: { patientId: 'P_999999999', dateOfBirth: '1985-02-03' } });
    assert.equal(wrongDob.status, 404);
    assert.equal(unknown.status, 404);
    assert.equal(wrongDob.json.message, unknown.json.message, 'same answer: no hint which part was wrong');
    assert.equal((await walkIn(docOut, patient, 'not-a-date')).status, 400);

    const ok = await walkIn(docOut, patient, '1985-02-03');
    assert.equal(ok.status, 200);
    const profileId = ok.data.patient.id;
    assert.equal((await logVisit(docOut, profileId, away.hospital.id, 'First visit')).status, 201);
    const link = await sys().doctorPatient.findUnique({ where: { doctorId_patientId: { doctorId: docOut.profile.id, patientId: profileId } } });
    assert.equal(link.reason, 'walk_in');
  });

  test("an emergency assigned to a colleague stays theirs; once it's moved to a doctor, that doctor can respond and see the patient", async () => {
    const { patient, session, profileId, assigned } = await checkIn(home, 'Emergency Person');
    const colleague = assigned === docA ? docB : docA;
    await t.api(`/api/citizen/sessions/${session.id}/answer`, { method: 'POST', token: patient.token, body: { answer: 'severe chest pain', questionNumber: 1 } });
    const alert = await sys().emergencyAlert.findFirst({ where: { sessionId: session.id } });

    assert.equal((await t.api(`/api/provider/patients/${profileId}`, { token: colleague.token })).status, 404, "not the colleague's emergency");
    assert.equal((await t.api(`/api/provider/patients/${profileId}`, { token: docOut.token })).status, 404, 'not at another hospital');
    const refused = await t.api(`/api/provider/alerts/${alert.id}/acknowledge`, { method: 'POST', token: colleague.token, body: { actionTaken: 'Seen in ER' } });
    assert.equal(refused.status, 403);

    // Unanswered, it escalates to the colleague: now their patient, and theirs to respond to.
    const { escalateAlert } = await import('../src/services/escalationService.js');
    assert.equal(await escalateAlert(alert.id), true);
    assert.equal((await t.api(`/api/provider/patients/${profileId}`, { token: colleague.token })).data.access, 'full');

    const ack = await t.api(`/api/provider/alerts/${alert.id}/acknowledge`, { method: 'POST', token: colleague.token, body: { actionTaken: 'Seen in ER' } });
    assert.equal(ack.status, 200);
    assert.equal((await t.api(`/api/provider/alerts/${alert.id}/acknowledge`, { method: 'POST', token: assigned.token, body: { actionTaken: 'late' } })).status, 403, 'no longer theirs');
  });
});

describe('database: row-level security for doctors', () => {
  const asDoctor = async (doctor, sql, params = []) => {
    await db.query('BEGIN');
    try {
      await db.query(
        `SELECT set_config('app.role', 'doctor', true), set_config('app.user_id', $1, true), set_config('app.doctor_id', $2, true)`,
        [doctor.profile.userId, doctor.profile.id],
      );
      return (await db.query(sql, params)).rows;
    } finally {
      await db.query('ROLLBACK');
    }
  };

  test("a doctor's context sees only their patients' profiles and records", async () => {
    const { profileId, assigned } = await checkIn(home, 'Db Visible');
    await sys().medicalRecord.create({ data: { patientId: profileId, doctorId: assigned.profile.id, diagnosis: 'Seen', hospitalId: home.hospital.id } });

    const mine = await asDoctor(assigned, 'SELECT (SELECT COUNT(*) FROM "PatientProfile" WHERE id = $1)::int AS p, (SELECT COUNT(*) FROM "MedicalRecord" WHERE "patientId" = $1)::int AS r', [profileId]);
    assert.deepEqual(mine[0], { p: 1, r: 1 });
    const other = await asDoctor(docOut, 'SELECT (SELECT COUNT(*) FROM "PatientProfile" WHERE id = $1)::int AS p, (SELECT COUNT(*) FROM "MedicalRecord" WHERE "patientId" = $1)::int AS r', [profileId]);
    assert.deepEqual(other[0], { p: 0, r: 0 });
    const queueOnly = await checkIn(home, 'Db Queue Only');
    await sys().intakeSession.update({ where: { id: queueOnly.session.id }, data: { doctorId: null } });
    await sys().doctorPatient.deleteMany({ where: { patientId: queueOnly.profileId } });
    const seen = await asDoctor(docA, 'SELECT (SELECT COUNT(*) FROM "IntakeSession" WHERE id = $1)::int AS s, (SELECT COUNT(*) FROM "PatientProfile" WHERE id = $2)::int AS p', [queueOnly.session.id, queueOnly.profileId]);
    assert.deepEqual(seen[0], { s: 1, p: 0 }, 'a queued check-in is visible, the profile is not');
    const users = await asDoctor(docOut, 'SELECT COUNT(*)::int AS n FROM "User"');
    assert.equal(users[0].n, 1, 'a doctor sees only their own user row');
  });

  test('a doctor cannot grant themselves access or write records for strangers', async () => {
    const { profileId } = await checkIn(home, 'Db Stranger');
    await assert.rejects(
      asDoctor(docOut, `INSERT INTO "DoctorPatient" ("doctorId", "patientId", "reason") VALUES ($1, $2, 'self')`, [docOut.profile.id, profileId]),
      /row-level security/,
    );
    await assert.rejects(
      asDoctor(docOut, `INSERT INTO "MedicalRecord" (id, "patientId", "doctorId", diagnosis, "updatedAt") VALUES (gen_random_uuid()::text, $1, $2, 'x', NOW())`, [profileId, docOut.profile.id]),
      /row-level security/,
    );
    await assert.rejects(
      asDoctor(docOut, `INSERT INTO "MedicalRecord" (id, "patientId", "doctorId", diagnosis, "updatedAt") VALUES (gen_random_uuid()::text, $1, $2, 'x', NOW())`, [profileId, docA.profile.id]),
      /row-level security/,
      'nor as another doctor',
    );
  });

  test('a doctor cannot take a check-in that is not in their queue', async () => {
    const { session } = await checkIn(home, 'Db Claim');
    await sys().intakeSession.update({ where: { id: session.id }, data: { doctorId: null } });
    const rows = await asDoctor(docOut, `UPDATE "IntakeSession" SET "doctorId" = $1 WHERE id = $2 RETURNING id`, [docOut.profile.id, session.id]);
    assert.equal(rows.length, 0, 'invisible to a doctor at another hospital');
  });
});
