import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApi } from './support/helpers.js';

let t;
let admin;
let facility;
let doctor;

before(async () => {
  t = await startTestApi();
  admin = await t.createAdmin();
  facility = await t.createFacility(admin.token);
  doctor = await t.registerDoctor({ hospitalId: facility.hospital.id, departmentId: facility.department.id });
  const p = await t.registerPatient({ name: 'Very Private Name' });
  await t.api('/api/citizen/sessions', { method: 'POST', token: p.token, body: { hospitalId: facility.hospital.id } });
});

after(async () => { await t.close(); });

describe('admin API', () => {
  test('only admins can use it', async () => {
    assert.equal((await t.api('/api/admin/analytics/overview', { token: doctor.token })).status, 403);
    assert.equal((await t.api('/api/admin/analytics/overview')).status, 401);
  });

  test('analytics overview returns aggregates only, no patient details', async () => {
    const r = await t.api('/api/admin/analytics/overview', { token: admin.token });
    assert.equal(r.status, 200);
    assert.equal(r.data.daily.length, 14);
    assert.ok(r.data.totals.patients >= 1);
    assert.ok(r.data.sessionsByStatus.PENDING >= 1);
    assert.doesNotMatch(JSON.stringify(r.json), /Very Private Name|@example\.com/);
  });

  test('facility metrics include the new hospital', async () => {
    const r = await t.api('/api/admin/analytics/facilities', { token: admin.token });
    const f = r.data.facilities.find((x) => x.id === facility.hospital.id);
    assert.equal(f.doctors, 1);
    assert.equal(f.departments, 1);
  });

  test('system health reports database, AI and email status', async () => {
    const r = await t.api('/api/admin/system/health', { token: admin.token });
    assert.equal(r.data.database.status, 'ok');
    assert.equal(r.data.ai.status, 'ok');
    assert.equal(r.data.email.transport, 'test outbox');
  });

  test('doctor list can be filtered to pending approvals', async () => {
    const pending = await t.registerDoctor({ approve: false, name: 'Pending Doc' });
    const r = await t.api('/api/admin/doctors?status=pending&limit=100', { token: admin.token });
    assert.ok(r.data.doctors.some((d) => d.email === pending.email));
    assert.ok(r.data.doctors.every((d) => d.isActive === false));
  });

  test('duplicate hospital-department links are rejected', async () => {
    const r = await t.api(`/api/admin/hospitals/${facility.hospital.id}/departments/${facility.department.id}`, { method: 'POST', token: admin.token });
    assert.equal(r.status, 409);
  });

  test('validation errors are 400s', async () => {
    assert.equal((await t.api('/api/admin/hospitals/not-a-uuid', { token: admin.token })).status, 400);
    assert.equal((await t.api('/api/admin/hospitals', { method: 'POST', token: admin.token, body: { name: '' } })).status, 400);
    assert.equal((await t.api(`/api/admin/hospitals/${facility.hospital.id}`, { method: 'PATCH', token: admin.token, body: {} })).status, 400);
  });

  test('deleted hospitals disappear from the public catalog', async () => {
    const h = await t.api('/api/admin/hospitals', { method: 'POST', token: admin.token, body: { name: 'Temp Hospital', address: 'x', city: 'y' } });
    await t.api(`/api/admin/hospitals/${h.data.hospital.id}`, { method: 'DELETE', token: admin.token });
    const catalog = await t.api('/api/catalog/hospitals');
    assert.ok(!catalog.data.hospitals.some((x) => x.id === h.data.hospital.id));
  });
});

describe('misc', () => {
  test('health and 404', async () => {
    assert.equal((await t.api('/health')).status, 200);
    assert.equal((await t.api('/api/nope')).status, 404);
  });

  test('request IDs are echoed and sanitised', async () => {
    const ok = await fetch(`${t.baseUrl}/health`, { headers: { 'X-Request-ID': 'abc-123' } });
    assert.equal(ok.headers.get('x-request-id'), 'abc-123');
    const bad = await fetch(`${t.baseUrl}/health`, { headers: { 'X-Request-ID': '<script>' } });
    assert.notEqual(bad.headers.get('x-request-id'), '<script>');
  });
});

describe('read-only admin (the public demo account)', () => {
  let viewer;
  before(async () => { viewer = await t.createAdmin({ readOnly: true }); });

  test('can open every admin page', async () => {
    for (const path of [
      '/api/admin/analytics/overview', '/api/admin/analytics/facilities', '/api/admin/system/health',
      '/api/admin/hospitals', `/api/admin/hospitals/${facility.hospital.id}`, '/api/admin/departments',
      '/api/admin/hospital-admins', '/api/admin/doctors?status=pending',
    ]) {
      assert.equal((await t.api(path, { token: viewer.token })).status, 200, path);
    }
  });

  test('every change is refused and nothing is written', async () => {
    const pending = await t.registerDoctor({ approve: false, name: 'Still Pending' });
    const attempts = [
      ['/api/admin/hospitals', 'POST', { name: 'Demo Vandal Hospital', address: '1 Road', city: 'Pune' }],
      [`/api/admin/hospitals/${facility.hospital.id}`, 'PATCH', { name: 'Renamed' }],
      [`/api/admin/hospitals/${facility.hospital.id}`, 'DELETE'],
      ['/api/admin/departments', 'POST', { name: 'Demo Vandal Dept' }],
      [`/api/admin/hospitals/${facility.hospital.id}/departments/${facility.department.id}`, 'DELETE'],
      [`/api/admin/hospitals/${facility.hospital.id}/doctors/${doctor.profile.id}`, 'DELETE'],
      [`/api/admin/hospitals/${facility.hospital.id}/admins`, 'POST', { email: 'vandal@example.com', fullName: 'Vandal' }],
      [`/api/admin/doctors/${pending.profile.id}/status`, 'PATCH', { isActive: true }],
    ];
    for (const [path, method, body] of attempts) {
      const r = await t.api(path, { method, token: viewer.token, body });
      assert.equal(r.status, 403, `${method} ${path}`);
      assert.match(r.json.message, /read-only demo account/);
    }

    const { systemPrisma: db } = t.prisma;
    const hospital = await db.hospital.findUnique({ where: { id: facility.hospital.id } });
    assert.equal(hospital.name, facility.hospital.name);
    assert.equal(hospital.deletedAt, null);
    assert.equal(await db.hospital.count({ where: { name: 'Demo Vandal Hospital' } }), 0);
    assert.equal(await db.department.count({ where: { name: 'Demo Vandal Dept' } }), 0);
    assert.equal((await db.doctorProfile.findUnique({ where: { id: pending.profile.id } })).isActive, false);
  });

  test('/auth/me tells the portal the account is read-only', async () => {
    assert.equal((await t.api('/api/auth/me', { token: viewer.token })).data.user.readOnly, true);
    assert.equal((await t.api('/api/auth/me', { token: admin.token })).data.user.readOnly, false);
  });

  test('the flag is read on every change, so clearing it applies at once', async () => {
    const { systemPrisma: db } = t.prisma;
    const other = await t.createAdmin({ readOnly: true });
    const body = { name: `Dept ${Date.now()}` };
    assert.equal((await t.api('/api/admin/departments', { method: 'POST', token: other.token, body })).status, 403);
    await db.user.update({ where: { email: other.email }, data: { readOnly: false } });
    assert.equal((await t.api('/api/admin/departments', { method: 'POST', token: other.token, body })).status, 201);
  });
});
