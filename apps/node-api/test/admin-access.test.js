import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApi, unique } from './support/helpers.js';

let t;
let admin;
let viewer;

before(async () => {
  t = await startTestApi();
  admin = await t.createAdmin();
  viewer = await t.createAdmin({ readOnly: true });
});

after(async () => { await t.close(); });

const db = () => t.prisma.systemPrisma;

async function requestAccess({ email = `${unique('want')}@example.com`, fullName = 'Asha Verma', reason = 'I run operations for the Pune region.', ...extra } = {}) {
  const sent = await t.api('/api/auth/admin-access/send-otp', { method: 'POST', body: { email } });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  const r = await t.api('/api/auth/admin-access/request', { method: 'POST', body: { email, otpCode: t.otp(email), fullName, reason, ...extra } });
  return { email, fullName, reason, r };
}

const pendingFor = async (email, token = admin.token) => {
  const list = await t.api('/api/admin/access-requests?status=pending', { token });
  return list.data.requests.find((x) => x.email === email);
};

describe('requesting admin access', () => {
  test('a verified request is stored as pending and every full admin is emailed', async () => {
    const { email, r } = await requestAccess();
    assert.equal(r.status, 201);
    assert.equal(r.data.request.status, 'PENDING');

    const notice = t.notices(admin.email).at(-1);
    assert.match(notice.subject, /asked for admin access/);
    assert.match(notice.text, new RegExp(email.replace('.', '\\.')));
    assert.match(notice.text, /\/admins/);
    assert.equal(t.notices(viewer.email).length, 0, 'read-only admins are not asked to review');
  });

  test('a wrong code stores nothing', async () => {
    const email = `${unique('want')}@example.com`;
    await t.api('/api/auth/admin-access/send-otp', { method: 'POST', body: { email } });
    const r = await t.api('/api/auth/admin-access/request', { method: 'POST', body: { email, otpCode: '000000', fullName: 'X Y', reason: 'Because I would like to help.' } });
    assert.equal(r.status, 400);
    assert.equal(await db().adminAccessRequest.count({ where: { email } }), 0);
  });

  test('existing accounts and a second pending request are refused', async () => {
    const taken = await t.api('/api/auth/admin-access/send-otp', { method: 'POST', body: { email: admin.email } });
    assert.equal(taken.status, 409);

    const { email } = await requestAccess();
    const again = await t.api('/api/auth/admin-access/send-otp', { method: 'POST', body: { email } });
    assert.equal(again.status, 409);
    assert.match(again.json.message, /already waiting/);
  });

  test('the reason must say something', async () => {
    const email = `${unique('want')}@example.com`;
    await t.api('/api/auth/admin-access/send-otp', { method: 'POST', body: { email } });
    const r = await t.api('/api/auth/admin-access/request', { method: 'POST', body: { email, otpCode: t.otp(email), fullName: 'X Y', reason: 'pls' } });
    assert.equal(r.status, 400);
  });

  test('other roles cannot see or decide requests, and the table is system-only under RLS', async () => {
    await requestAccess();
    const doctor = await t.registerDoctor();
    assert.equal((await t.api('/api/admin/access-requests', { token: doctor.token })).status, 403);

    const { scopedPrisma } = t.prisma;
    assert.equal(await scopedPrisma({ role: 'admin', userId: admin.id }).adminAccessRequest.count(), 0);
    assert.ok(await db().adminAccessRequest.count() > 0);
  });
});

describe('approving and rejecting', () => {
  test('approval creates a password-less admin who sets a password with "Forgot password"', async () => {
    const { email, fullName } = await requestAccess({ fullName: 'Ravi Menon' });
    const req = await pendingFor(email);
    const r = await t.api(`/api/admin/access-requests/${req.id}/approve`, { method: 'POST', token: admin.token });
    assert.equal(r.status, 200);
    assert.match(r.data.loginId, /^A_\d+$/);

    const user = await db().user.findUnique({ where: { email } });
    assert.equal(user.role, 'ADMIN');
    assert.equal(user.passwordHash, null);
    assert.equal(user.readOnly, false);
    assert.match(t.notices(email).at(-1).text, /Forgot password/);

    // Sets a password the usual way, then signs in as a full admin.
    await t.api('/api/auth/password/forgot', { method: 'POST', body: { email } });
    const reset = await t.api('/api/auth/password/reset', { method: 'POST', body: { email, otpCode: t.otp(email), newPassword: 'NewAdmin1pass' } });
    assert.equal(reset.status, 200, JSON.stringify(reset.json));
    const token = await t.login(email, 'NewAdmin1pass');
    assert.equal((await t.api('/api/admin/analytics/overview', { token })).status, 200);

    const decided = (await t.api('/api/admin/access-requests?status=approved', { token: admin.token })).data.requests.find((x) => x.email === email);
    assert.equal(decided.decidedBy, admin.email);
    const listed = (await t.api('/api/admin/admins', { token: admin.token })).data.admins.find((a) => a.email === email);
    assert.equal(listed.fullName, fullName);
    assert.equal(listed.passwordSet, true);
  });

  test('a decided request cannot be decided again', async () => {
    const { email } = await requestAccess();
    const req = await pendingFor(email);
    await t.api(`/api/admin/access-requests/${req.id}/approve`, { method: 'POST', token: admin.token });
    const again = await t.api(`/api/admin/access-requests/${req.id}/reject`, { method: 'POST', token: admin.token, body: {} });
    assert.equal(again.status, 409);
  });

  test('rejection emails the note and creates no account', async () => {
    const { email } = await requestAccess();
    const req = await pendingFor(email);
    const r = await t.api(`/api/admin/access-requests/${req.id}/reject`, { method: 'POST', token: admin.token, body: { note: 'Please ask your regional lead.' } });
    assert.equal(r.status, 200);
    assert.equal(await db().user.count({ where: { email } }), 0);
    assert.match(t.notices(email).at(-1).text, /regional lead/);

    // A rejected person may ask again later (after the 60 s code cooldown).
    await db().otpCode.deleteMany({ where: { email } });
    const second = await requestAccess({ email });
    assert.equal(second.r.status, 201);
  });

  test('the read-only demo admin can see requests but not decide them', async () => {
    const { email } = await requestAccess();
    const req = await pendingFor(email, viewer.token);
    assert.ok(req);
    const r = await t.api(`/api/admin/access-requests/${req.id}/approve`, { method: 'POST', token: viewer.token });
    assert.equal(r.status, 403);
    assert.equal(await db().user.count({ where: { email } }), 0);
  });
});

describe('requesting to be a hospital admin', () => {
  let facility;
  before(async () => { facility = await t.createFacility(admin.token); });

  test('approval creates the hospital admin for that hospital, who signs in to the hospital panel', async () => {
    const { email, r } = await requestAccess({ fullName: 'Kavya Iyer', role: 'HOSPITAL_ADMIN', hospitalId: facility.hospital.id });
    assert.equal(r.status, 201);
    assert.equal(r.data.request.role, 'HOSPITAL_ADMIN');
    assert.match(t.notices(admin.email).at(-1).text, new RegExp(`admin of ${facility.hospital.name}`));

    const req = await pendingFor(email);
    assert.equal(req.role, 'HOSPITAL_ADMIN');
    assert.equal(req.hospital.id, facility.hospital.id);
    const approved = await t.api(`/api/admin/access-requests/${req.id}/approve`, { method: 'POST', token: admin.token });
    assert.equal(approved.status, 200);
    assert.match(approved.data.loginId, /^H_\d+$/);
    assert.match(t.notices(email).at(-1).text, /hospital panel/);

    const profile = await db().hospitalAdminProfile.findUnique({ where: { email } });
    assert.equal(profile.hospitalId, facility.hospital.id);
    assert.equal(profile.fullName, 'Kavya Iyer');

    await t.api('/api/auth/password/forgot', { method: 'POST', body: { email } });
    await t.api('/api/auth/password/reset', { method: 'POST', body: { email, otpCode: t.otp(email), newPassword: 'Hospital1pass' } });
    const token = await t.login(email, 'Hospital1pass');
    const overview = await t.api('/api/hospital/overview', { token });
    assert.equal(overview.status, 200, JSON.stringify(overview.json));
    // A hospital admin is not a platform admin.
    assert.equal((await t.api('/api/admin/analytics/overview', { token })).status, 403);
  });

  test('a hospital request needs a real hospital', async () => {
    const email = `${unique('want')}@example.com`;
    await t.api('/api/auth/admin-access/send-otp', { method: 'POST', body: { email } });
    const body = { email, otpCode: t.otp(email), fullName: 'X Y', reason: 'I manage the front desk here.', role: 'HOSPITAL_ADMIN' };
    assert.equal((await t.api('/api/auth/admin-access/request', { method: 'POST', body })).status, 400, 'no hospital');
    const missing = await t.api('/api/auth/admin-access/request', { method: 'POST', body: { ...body, hospitalId: '00000000-0000-4000-8000-000000000000' } });
    assert.equal(missing.status, 400);
    assert.match(missing.json.message, /hospital/i);
    assert.equal(await db().adminAccessRequest.count({ where: { email } }), 0);
  });

  test("a request for a hospital deleted since can't be approved, only rejected", async () => {
    const other = await t.createFacility(admin.token);
    const { email } = await requestAccess({ role: 'HOSPITAL_ADMIN', hospitalId: other.hospital.id });
    await db().hospital.update({ where: { id: other.hospital.id }, data: { deletedAt: new Date() } });
    const req = await pendingFor(email);
    assert.equal((await t.api(`/api/admin/access-requests/${req.id}/approve`, { method: 'POST', token: admin.token })).status, 409);
    assert.equal((await t.api(`/api/admin/access-requests/${req.id}/reject`, { method: 'POST', token: admin.token, body: {} })).status, 200);
  });
});

describe('revoking and restoring admins', () => {
  test('revoking signs the admin out at once, and restoring lets them back in', async () => {
    const other = await t.createAdmin();
    const r = await t.api(`/api/admin/admins/${other.id}/status`, { method: 'PATCH', token: admin.token, body: { isActive: false } });
    assert.equal(r.status, 200);
    assert.equal((await t.api('/api/admin/analytics/overview', { token: other.token })).status, 401);
    await assert.rejects(t.login(other.email, other.password), { status: 401 });

    await t.api(`/api/admin/admins/${other.id}/status`, { method: 'PATCH', token: admin.token, body: { isActive: true } });
    const token = await t.login(other.email, other.password);
    assert.equal((await t.api('/api/admin/analytics/overview', { token })).status, 200);
  });

  test("admins can't revoke themselves", async () => {
    const r = await t.api(`/api/admin/admins/${admin.id}/status`, { method: 'PATCH', token: admin.token, body: { isActive: false } });
    assert.equal(r.status, 403);
  });

  test('the last active full admin can never be revoked (service safety net)', async () => {
    // Through the API this can't happen: the caller is itself an active full admin
    // and can't revoke itself. The service still refuses, in case a caller changes.
    const { setAdminActive } = await import('../src/services/adminAccessService.js');
    const others = await db().user.findMany({ where: { role: 'ADMIN', isActive: true, readOnly: false, id: { not: admin.id } }, select: { id: true } });
    await db().user.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { isActive: false } });
    try {
      await assert.rejects(setAdminActive(admin.id, { id: 'not-an-admin' }, false), { status: 409 });
      // Read-only admins don't count as someone who can manage the platform.
      assert.equal((await db().user.findUnique({ where: { id: admin.id } })).isActive, true);
    } finally {
      await db().user.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { isActive: true } });
    }
  });

  test('a read-only admin cannot revoke anyone', async () => {
    const other = await t.createAdmin();
    const r = await t.api(`/api/admin/admins/${other.id}/status`, { method: 'PATCH', token: viewer.token, body: { isActive: false } });
    assert.equal(r.status, 403);
  });

  test('the admin list shows who is read-only and who has set a password', async () => {
    const r = await t.api('/api/admin/admins', { token: admin.token });
    assert.equal(r.status, 200);
    assert.equal(r.data.me, admin.id);
    const row = r.data.admins.find((a) => a.email === viewer.email);
    assert.equal(row.readOnly, true);
    assert.equal(row.passwordSet, true);
    assert.equal('passwordHash' in row, false);
  });
});
