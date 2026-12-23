// Patients choosing their doctor, and who at the hospital sees an emergency.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApi, unique } from './support/helpers.js';

let t;
let admin;
let home;
let other;
let docA;
let docB;
let outsider;
let pending;
let hospAdmin;

before(async () => {
  t = await startTestApi();
  admin = await t.createAdmin();
  home = await t.createFacility(admin.token);
  other = await t.createFacility(admin.token);
  docA = await t.registerDoctor({ hospitalId: home.hospital.id, departmentId: home.department.id, name: 'Asha Menon' });
  docB = await t.registerDoctor({ hospitalId: home.hospital.id, departmentId: home.department.id, name: 'Bilal Khan' });
  outsider = await t.registerDoctor({ hospitalId: other.hospital.id, departmentId: other.department.id, name: 'Other Hospital' });
  pending = await t.registerDoctor({ hospitalId: home.hospital.id, departmentId: home.department.id, name: 'Not Approved', approve: false });

  const email = `${unique('hadmin')}@example.com`;
  await t.api(`/api/admin/hospitals/${home.hospital.id}/admins`, { method: 'POST', token: admin.token, body: { email, fullName: 'Hosp Admin' } });
  await t.api('/api/auth/password/forgot', { method: 'POST', body: { email } });
  await t.api('/api/auth/password/reset', { method: 'POST', body: { email, otpCode: t.otp(email), newPassword: 'Hospital1A' } });
  hospAdmin = { token: await t.login(email, 'Hospital1A') };
});

after(async () => { await t.close(); });

const start = (token, body) => t.api('/api/citizen/sessions', { method: 'POST', token, body });
const answer = (token, sessionId, text) =>
  t.api(`/api/citizen/sessions/${sessionId}/answer`, { method: 'POST', token, body: { answer: text, questionNumber: 1 } });

describe('patients choosing a doctor', () => {
  test("the list shows the hospital's approved doctors only", async () => {
    const p = await t.registerPatient();
    const r = await t.api(`/api/citizen/doctors?hospitalId=${home.hospital.id}`, { token: p.token });
    assert.equal(r.status, 200);
    const names = r.data.doctors.map((d) => d.fullName);
    assert.ok(names.includes('Asha Menon') && names.includes('Bilal Khan'));
    assert.ok(!names.includes('Other Hospital'), 'other hospitals are not listed');
    assert.ok(!names.includes('Not Approved'), 'doctors awaiting approval are not listed');
    assert.ok(r.data.doctors.every((d) => !('load' in d)), 'workload is never shown');

    const filtered = await t.api(`/api/citizen/doctors?hospitalId=${other.hospital.id}&departmentId=${other.department.id}`, { token: p.token });
    assert.deepEqual(filtered.data.doctors.map((d) => d.fullName), ['Other Hospital']);
    assert.equal((await t.api(`/api/citizen/doctors?hospitalId=${home.hospital.id}`)).status, 401);
  });

  test('the chosen doctor gets the check-in, even when busier, and can see the patient', async () => {
    // Give docB more open check-ins than docA, so automatic assignment would pick docA.
    for (let i = 0; i < 2; i++) {
      const filler = await t.registerPatient();
      await start(filler.token, { hospitalId: home.hospital.id, doctorId: docB.profile.id });
    }
    const p = await t.registerPatient({ name: 'Chooses Bilal' });
    const r = await start(p.token, { hospitalId: home.hospital.id, departmentId: home.department.id, doctorId: docB.profile.id });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.equal(r.data.session.doctor.fullName, 'Bilal Khan');

    // The assignment grants access: Bilal can open the patient's profile.
    const profile = await t.prisma.systemPrisma.patientProfile.findUnique({ where: { email: p.email } });
    assert.equal((await t.api(`/api/provider/patients/${profile.id}`, { token: docB.token })).status, 200);
  });

  test('without a choice, the least-busy doctor is still assigned', async () => {
    const p = await t.registerPatient();
    const r = await start(p.token, { hospitalId: home.hospital.id, departmentId: home.department.id });
    assert.equal(r.status, 201);
    assert.equal(r.data.session.doctor.fullName, 'Asha Menon');
  });

  test('a doctor who cannot take the check-in is refused', async () => {
    const p = await t.registerPatient();
    for (const [body, why] of [
      [{ hospitalId: home.hospital.id, doctorId: outsider.profile.id }, 'another hospital'],
      [{ hospitalId: home.hospital.id, doctorId: pending.profile.id }, 'awaiting approval'],
      [{ hospitalId: other.hospital.id, departmentId: other.department.id, doctorId: docA.profile.id }, 'not at that hospital'],
      [{ doctorId: docA.profile.id }, 'no hospital chosen'],
    ]) {
      const r = await start(p.token, body);
      assert.equal(r.status, 400, `${why}: ${JSON.stringify(r.json)}`);
    }
  });
});

describe('emergencies at the hospital', () => {
  let alertId;
  let sessionId;

  before(async () => {
    const p = await t.registerPatient({ name: 'Emergency Patient' });
    const s = await start(p.token, { hospitalId: home.hospital.id, departmentId: home.department.id, doctorId: docA.profile.id });
    sessionId = s.data.session.id;
    const r = await answer(p.token, sessionId, 'I have severe chest pain and I cannot breathe');
    assert.equal(r.data.emergency, true);
  });

  const openFor = async (doctor) => (await t.api('/api/provider/emergencies', { token: doctor.token })).data.emergencies;
  const respond = (doctor, id) =>
    t.api(`/api/provider/alerts/${id}/acknowledge`, { method: 'POST', token: doctor.token, body: { actionTaken: 'Moved to resuscitation' } });

  test('no doctor is assigned automatically; every doctor at the hospital sees it', async () => {
    const a = (await openFor(docA)).find((e) => e.sessionId === sessionId);
    const b = (await openFor(docB)).find((e) => e.sessionId === sessionId);
    alertId = a.alertId;
    assert.equal(a.assignedToMe, false, 'not even the doctor the patient chose');
    assert.equal(b.assignedToMe, false);
    assert.equal(b.hospital.id, home.hospital.id);
    assert.ok(!('patient' in b), 'the patient is not identified in the list');
    const alert = await t.prisma.systemPrisma.emergencyAlert.findUnique({ where: { id: alertId } });
    assert.equal(alert.doctorId, null);
  });

  test('doctors at other hospitals do not see it', async () => {
    assert.ok(!(await openFor(outsider)).some((e) => e.alertId === alertId));
  });

  test('once the hospital admin assigns it, only that doctor sees it, and it no longer escalates', async () => {
    const r = await t.api(`/api/hospital/emergencies/${alertId}/assign`, { method: 'POST', token: hospAdmin.token, body: { doctorId: docB.profile.id } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal((await openFor(docB)).find((e) => e.alertId === alertId).assignedToMe, true);
    assert.ok(!(await openFor(docA)).some((e) => e.alertId === alertId));
    assert.equal((await respond(docA, alertId)).status, 403);
    const { escalateAlert } = await import('../src/services/escalationService.js');
    assert.equal(await escalateAlert(alertId), false, 'the hospital is handling it');
    // Not to a doctor of another hospital.
    const wrong = await t.api(`/api/hospital/emergencies/${alertId}/assign`, { method: 'POST', token: hospAdmin.token, body: { doctorId: outsider.profile.id } });
    assert.equal(wrong.status, 400);
  });

  test('the assigned doctor responds, which closes it', async () => {
    const r = await respond(docB, alertId);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.ok(!(await openFor(docB)).some((e) => e.alertId === alertId));
  });

  test('without the hospital admin, the first doctor to respond takes it', async () => {
    const p = await t.registerPatient({ name: 'Second Emergency' });
    const s = await start(p.token, { hospitalId: home.hospital.id, departmentId: home.department.id, doctorId: docA.profile.id });
    await answer(p.token, s.data.session.id, 'I have severe chest pain and I cannot breathe');
    const forB = (await openFor(docB)).find((e) => e.sessionId === s.data.session.id);

    const r = await respond(docB, forB.alertId);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.data.alert.doctorId, docB.profile.id);
    assert.notEqual((await respond(docA, forB.alertId)).status, 200, 'already taken');
    assert.ok(!(await openFor(docA)).some((e) => e.alertId === forB.alertId));
  });
});
