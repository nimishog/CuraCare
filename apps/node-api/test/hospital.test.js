// Hospital panel: a hospital admin sees and manages only their own hospital.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { emulatorSignIn, eventually, startTestApi, unique } from './support/helpers.js';

let t;
let admin;
let home;
let other;
let hospAdmin;
let doctor;
let otherDoctor;

before(async () => {
  t = await startTestApi();
  admin = await t.createAdmin();
  home = await t.createFacility(admin.token);
  other = await t.createFacility(admin.token);
  doctor = await t.registerDoctor({ hospitalId: home.hospital.id, departmentId: home.department.id, name: 'Home Doc' });
  otherDoctor = await t.registerDoctor({ hospitalId: other.hospital.id, departmentId: other.department.id, name: 'Other Doc' });

  // Platform admin creates the hospital admin; they set their password via the reset flow.
  const email = `${unique('hadmin')}@example.com`;
  const created = await t.api(`/api/admin/hospitals/${home.hospital.id}/admins`, { method: 'POST', token: admin.token, body: { email, fullName: 'Hosp Admin' } });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  await t.api('/api/auth/password/forgot', { method: 'POST', body: { email } });
  await t.api('/api/auth/password/reset', { method: 'POST', body: { email, otpCode: t.otp(email), newPassword: 'Hospital1A' } });
  hospAdmin = { email, token: await emulatorSignIn('accounts:signInWithPassword', { email, password: 'Hospital1A' }) };

  // Activity at both hospitals: an emergency at each.
  for (const [fac, name] of [[home, 'Home Patient'], [other, 'Other Patient']]) {
    const p = await t.registerPatient({ name });
    const s = await t.api('/api/citizen/sessions', { method: 'POST', token: p.token, body: { hospitalId: fac.hospital.id, departmentId: fac.department.id } });
    await t.api(`/api/citizen/sessions/${s.data.session.id}/answer`, { method: 'POST', token: p.token, body: { answer: 'severe chest pain', questionNumber: 1 } });
  }
});

after(async () => { await t.close(); });

describe('hospital admin account', () => {
  test('signs in as HOSPITAL_ADMIN bound to their hospital', async () => {
    const me = await t.api('/api/auth/me', { token: hospAdmin.token });
    assert.equal(me.data.user.role, 'HOSPITAL_ADMIN');
    assert.equal(me.data.user.hospital.id, home.hospital.id);
  });

  test('duplicate emails are rejected', async () => {
    const r = await t.api(`/api/admin/hospitals/${home.hospital.id}/admins`, { method: 'POST', token: admin.token, body: { email: doctor.email, fullName: 'x' } });
    assert.equal(r.status, 409);
  });

  test('only hospital admins can use the panel; they cannot use admin or provider APIs', async () => {
    assert.equal((await t.api('/api/hospital/overview', { token: doctor.token })).status, 403);
    assert.equal((await t.api('/api/hospital/overview', { token: admin.token })).status, 403);
    assert.equal((await t.api('/api/admin/analytics/overview', { token: hospAdmin.token })).status, 403);
    assert.equal((await t.api('/api/provider/sessions', { token: hospAdmin.token })).status, 403);
  });
});

describe('scoped to their own hospital', () => {
  test('overview counts only this hospital', async () => {
    const r = await t.api('/api/hospital/overview', { token: hospAdmin.token });
    assert.equal(r.data.hospital.id, home.hospital.id);
    assert.equal(r.data.totals.openEmergencies, 1);
    assert.equal(r.data.totals.doctors, 1);
  });

  test('emergencies list shows only this hospital and no patient identity', async () => {
    const r = await t.api('/api/hospital/emergencies', { token: hospAdmin.token });
    assert.equal(r.data.alerts.length, 1);
    assert.doesNotMatch(JSON.stringify(r.json), /Home Patient|Other Patient|patient/i);
  });

  test('RLS: the hospital_admin context cannot read other hospitals or patient profiles', async () => {
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('app.role', 'hospital_admin', true), set_config('app.hospital_id', $1, true)`, [home.hospital.id]);
      const sessions = (await db.query('SELECT DISTINCT "hospitalId" FROM "IntakeSession"')).rows.map((r) => r.hospitalId);
      assert.deepEqual(sessions, [home.hospital.id]);
      assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM "PatientProfile"')).rows[0].n, 0);
      const upd = await db.query(`UPDATE "IntakeSession" SET "status" = 'VERIFIED' RETURNING id`);
      assert.equal(upd.rowCount, 0, 'read-only');
    } finally {
      await db.query('ROLLBACK');
      await db.end();
    }
  });

  test('doctors list contains only this hospital, and others cannot be managed', async () => {
    const r = await t.api('/api/hospital/doctors', { token: hospAdmin.token });
    assert.deepEqual(r.data.doctors.map((d) => d.fullName), ['Home Doc']);
    assert.equal((await t.api(`/api/hospital/doctors/${otherDoctor.profile.id}/approve`, { method: 'POST', token: hospAdmin.token })).status, 404);
    assert.equal((await t.api(`/api/hospital/doctors/${otherDoctor.profile.id}`, { method: 'DELETE', token: hospAdmin.token })).status, 404);
  });

  test('approves a pending doctor who joined this hospital', async () => {
    const pending = await t.registerDoctor({ hospitalId: home.hospital.id, approve: false, name: 'Pending Doc' });
    assert.equal((await t.api('/api/auth/me', { token: pending.token })).status, 403);
    const r = await t.api(`/api/hospital/doctors/${pending.profile.id}/approve`, { method: 'POST', token: hospAdmin.token });
    assert.equal(r.status, 200);
    assert.equal((await t.api('/api/auth/me', { token: pending.token })).status, 200);
  });

  test('removing a doctor only unlinks them from this hospital', async () => {
    const extra = await t.registerDoctor({ hospitalId: home.hospital.id, name: 'Leaving Doc' });
    await t.api(`/api/hospital/doctors/${extra.profile.id}`, { method: 'DELETE', token: hospAdmin.token });
    const list = await t.api('/api/hospital/doctors', { token: hospAdmin.token });
    assert.ok(!list.data.doctors.some((d) => d.id === extra.profile.id));
    assert.equal((await t.api('/api/auth/me', { token: extra.token })).status, 200, 'account still active');
  });

  test('departments can be offered and withdrawn, affecting the public catalog', async () => {
    const dep = await t.api('/api/admin/departments', { method: 'POST', token: admin.token, body: { name: `Cardiology ${unique('')}` } });
    const id = dep.data.department.id;
    assert.equal((await t.api(`/api/hospital/departments/${id}`, { method: 'POST', token: hospAdmin.token })).status, 200);
    let catalog = await t.api('/api/catalog/hospitals');
    assert.ok(catalog.data.hospitals.find((h) => h.id === home.hospital.id).departments.some((d) => d.id === id));
    assert.equal((await t.api(`/api/hospital/departments/${id}`, { method: 'DELETE', token: hospAdmin.token })).status, 200);
    catalog = await t.api('/api/catalog/hospitals');
    assert.ok(!catalog.data.hospitals.find((h) => h.id === home.hospital.id).departments.some((d) => d.id === id));
  });

  test("receives live emergencies for their hospital only", async () => {
    const sock = t.socket(hospAdmin.token);
    await sock.ready;
    for (const [fac, expect] of [[other, false], [home, true]]) {
      const p = await t.registerPatient();
      const s = await t.api('/api/citizen/sessions', { method: 'POST', token: p.token, body: { hospitalId: fac.hospital.id } });
      await t.api(`/api/citizen/sessions/${s.data.session.id}/answer`, { method: 'POST', token: p.token, body: { answer: 'unconscious', questionNumber: 1 } });
      const got = await eventually(() => sock.events.find((e) => e.event === 'emergency_alert' && e.data.sessionId === s.data.session.id), { timeout: expect ? 3000 : 800 });
      assert.equal(Boolean(got), expect);
    }
    sock.close();
  });
});

describe('emergency authority', () => {
  let homeAlert;
  let otherAlertId;

  before(async () => {
    const open = (await t.api('/api/hospital/emergencies', { token: hospAdmin.token })).data.alerts.filter((a) => !a.resolved);
    homeAlert = open[0];
    const otherAlert = await t.prisma.systemPrisma.emergencyAlert.findFirst({ where: { session: { hospitalId: other.hospital.id }, resolved: false } });
    otherAlertId = otherAlert.id;
  });

  test('assigns an open emergency to one of its doctors, who is alerted live', async () => {
    const second = await t.registerDoctor({ hospitalId: home.hospital.id, name: 'Second Doc' });
    const sock = t.socket(second.token);
    await sock.ready;
    const r = await t.api(`/api/hospital/emergencies/${homeAlert.id}/assign`, { method: 'POST', token: hospAdmin.token, body: { doctorId: second.profile.id } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.ok(await eventually(() => sock.events.find((e) => e.event === 'emergency_alert' && e.data.alertId === homeAlert.id)));
    sock.close();
    const alert = await t.prisma.systemPrisma.emergencyAlert.findUnique({ where: { id: homeAlert.id }, include: { session: true } });
    assert.equal(alert.doctorId, second.profile.id);
    assert.equal(alert.session.doctorId, second.profile.id);
    // the hospital took control: automatic escalation no longer overrides it
    const { escalateAlert } = await import('../src/services/escalationService.js');
    assert.equal(await escalateAlert(homeAlert.id), false);
  });

  test('cannot assign doctors from another hospital', async () => {
    const r = await t.api(`/api/hospital/emergencies/${homeAlert.id}/assign`, { method: 'POST', token: hospAdmin.token, body: { doctorId: otherDoctor.profile.id } });
    assert.equal(r.status, 400);
  });

  test("cannot touch another hospital's emergency", async () => {
    assert.equal((await t.api(`/api/hospital/emergencies/${otherAlertId}/assign`, { method: 'POST', token: hospAdmin.token, body: { doctorId: doctor.profile.id } })).status, 404);
    assert.equal((await t.api(`/api/hospital/emergencies/${otherAlertId}/resolve`, { method: 'POST', token: hospAdmin.token, body: { actionTaken: 'x' } })).status, 404);
  });

  test('closes an emergency with the action taken; it cannot be closed twice', async () => {
    assert.equal((await t.api(`/api/hospital/emergencies/${homeAlert.id}/resolve`, { method: 'POST', token: hospAdmin.token, body: { actionTaken: '' } })).status, 400);
    const r = await t.api(`/api/hospital/emergencies/${homeAlert.id}/resolve`, { method: 'POST', token: hospAdmin.token, body: { actionTaken: 'Moved to ER' } });
    assert.equal(r.status, 200);
    assert.equal(r.data.alert.resolved, true);
    assert.equal(r.data.alert.actionTaken, 'Moved to ER');
    assert.equal((await t.api(`/api/hospital/emergencies/${homeAlert.id}/resolve`, { method: 'POST', token: hospAdmin.token, body: { actionTaken: 'again' } })).status, 400);
    assert.equal((await t.api(`/api/hospital/emergencies/${homeAlert.id}/assign`, { method: 'POST', token: hospAdmin.token, body: { doctorId: doctor.profile.id } })).status, 400);
  });

  test('doctors and admins cannot use these actions', async () => {
    assert.equal((await t.api(`/api/hospital/emergencies/${otherAlertId}/resolve`, { method: 'POST', token: doctor.token, body: { actionTaken: 'x' } })).status, 403);
    assert.equal((await t.api(`/api/hospital/emergencies/${otherAlertId}/resolve`, { method: 'POST', token: admin.token, body: { actionTaken: 'x' } })).status, 403);
  });
});
