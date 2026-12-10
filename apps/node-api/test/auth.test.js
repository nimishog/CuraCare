import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { emulatorSignIn, startTestApi, unique } from './support/helpers.js';

let t;
before(async () => { t = await startTestApi(); });
after(async () => { await t.close(); });

describe('patient OTP sign-in', () => {
  test('sends a code without exposing it in the response', async () => {
    const email = `${unique()}@example.com`;
    const r = await t.api('/api/auth/patient/send-otp', { method: 'POST', body: { email } });
    assert.equal(r.status, 200);
    assert.doesNotMatch(JSON.stringify(r.json), /\d{6}/);
    assert.match(t.otp(email), /^\d{6}$/);
  });

  test('enforces the resend cooldown', async () => {
    const email = `${unique()}@example.com`;
    await t.api('/api/auth/patient/send-otp', { method: 'POST', body: { email } });
    const r = await t.api('/api/auth/patient/send-otp', { method: 'POST', body: { email } });
    assert.equal(r.status, 429);
    assert.ok(r.json.details.cooldownRemaining > 0);
  });

  test('limits how many codes one email can receive per hour', async () => {
    const email = `${unique()}@example.com`;
    const statuses = [];
    for (let i = 0; i < 6; i++) {
      // clear only the cooldown (latest code's age) so the hourly cap is what's tested
      await t.prisma.systemPrisma.otpCode.updateMany({ where: { email }, data: { createdAt: new Date(Date.now() - 2 * 60_000) } });
      statuses.push((await t.api('/api/auth/patient/send-otp', { method: 'POST', body: { email } })).status);
    }
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
  });

  test('locks the code after too many wrong guesses', async () => {
    const email = `${unique()}@example.com`;
    await t.api('/api/auth/patient/send-otp', { method: 'POST', body: { email } });
    const real = t.otp(email);
    const wrong = real === '000000' ? '111111' : '000000';
    let last;
    for (let i = 0; i < 5; i++) {
      last = await t.api('/api/auth/patient/verify-otp', { method: 'POST', body: { email, otpCode: wrong } });
    }
    assert.equal(last.status, 429);
    // even the correct code is now rejected
    const r = await t.api('/api/auth/patient/verify-otp', { method: 'POST', body: { email, otpCode: real } });
    assert.equal(r.status, 400);
  });

  test('a code works only once', async () => {
    const email = `${unique()}@example.com`;
    await t.api('/api/auth/patient/send-otp', { method: 'POST', body: { email } });
    const code = t.otp(email);
    const first = await t.api('/api/auth/patient/verify-otp', { method: 'POST', body: { email, otpCode: code } });
    const second = await t.api('/api/auth/patient/verify-otp', { method: 'POST', body: { email, otpCode: code } });
    assert.equal(first.status, 200);
    assert.equal(second.status, 400);
  });

  test('new patients register with a single-use ticket, returning patients get a token', async () => {
    const p = await t.registerPatient({ name: 'Asha Verma' });
    assert.match(p.user.P_ID, /^P_\d+$/);

    const me = await t.api('/api/auth/me', { token: p.token });
    assert.equal(me.data.user.role, 'PATIENT');
    assert.equal(me.data.user.fullName, 'Asha Verma');

    // returning sign-in skips registration
    await t.prisma.systemPrisma.otpCode.deleteMany({ where: { email: p.email } }); // bypass cooldown
    await t.api('/api/auth/patient/send-otp', { method: 'POST', body: { email: p.email } });
    const again = await t.api('/api/auth/patient/verify-otp', { method: 'POST', body: { email: p.email, otpCode: t.otp(p.email) } });
    assert.equal(again.data.needsRegistration, false);
    assert.ok(again.data.token);
  });

  test('registration tickets cannot be reused', async () => {
    const email = `${unique()}@example.com`;
    await t.api('/api/auth/patient/send-otp', { method: 'POST', body: { email } });
    const v = await t.api('/api/auth/patient/verify-otp', { method: 'POST', body: { email, otpCode: t.otp(email) } });
    const body = { registrationToken: v.data.registrationToken, fullName: 'Once Only', dateOfBirth: '1990-01-01' };
    assert.equal((await t.api('/api/auth/patient/register', { method: 'POST', body })).status, 201);
    assert.equal((await t.api('/api/auth/patient/register', { method: 'POST', body })).status, 400);
  });

  test('rejects malformed input', async () => {
    assert.equal((await t.api('/api/auth/patient/send-otp', { method: 'POST', body: { email: 'nope' } })).status, 400);
    assert.equal((await t.api('/api/auth/patient/verify-otp', { method: 'POST', body: { email: 'a@b.co', otpCode: '12' } })).status, 400);
    assert.equal((await t.api('/api/auth/patient/send-otp', { method: 'POST', raw: '{bad' })).status, 400);
  });
});

describe('doctor registration and approval', () => {
  test('a new doctor cannot use the API until an admin approves them', async () => {
    const admin = await t.createAdmin();
    const { hospital, department } = await t.createFacility(admin.token);
    const doc = await t.registerDoctor({ hospitalId: hospital.id, departmentId: department.id, approve: false });

    const before = await t.api('/api/auth/me', { token: doc.token });
    assert.equal(before.status, 403);
    assert.match(before.json.message, /awaiting administrator approval/);

    const approve = await t.api(`/api/admin/doctors/${doc.profile.id}/status`, { method: 'PATCH', token: admin.token, body: { isActive: true } });
    assert.equal(approve.status, 200);

    const afterApproval = await t.api('/api/auth/me', { token: doc.token });
    assert.equal(afterApproval.status, 200);
    assert.equal(afterApproval.data.user.role, 'DOCTOR');
  });

  test('duplicate doctor email is rejected', async () => {
    const doc = await t.registerDoctor();
    const r = await t.api('/api/auth/doctor/send-registration-otp', { method: 'POST', body: { email: doc.email } });
    assert.equal(r.status, 409);
  });

  test('weak passwords are rejected', async () => {
    const email = `${unique()}@example.com`;
    await t.api('/api/auth/doctor/send-registration-otp', { method: 'POST', body: { email } });
    const r = await t.api('/api/auth/doctor/register', {
      method: 'POST',
      body: { email, otpCode: t.otp(email), fullName: 'Weak', password: 'short', specialization: 'GP' },
    });
    assert.equal(r.status, 400);
  });
});

describe('tokens', () => {
  test('requests without a valid token are rejected', async () => {
    assert.equal((await t.api('/api/auth/me')).status, 401);
    assert.equal((await t.api('/api/auth/me', { token: 'not-a-token' })).status, 401);
  });

  test('logout revokes existing tokens', async () => {
    const p = await t.registerPatient();
    // Firebase revocation has 1s granularity: it rejects tokens issued *before*
    // the revocation second, so the token must be at least a second old.
    await new Promise((r) => setTimeout(r, 1100));
    assert.equal((await t.api('/api/auth/logout', { method: 'POST', token: p.token })).status, 200);
    assert.equal((await t.api('/api/auth/me', { token: p.token })).status, 401);
  });

  test('a fresh sign-in after logout works', async () => {
    const p = await t.registerPatient();
    await t.api('/api/auth/logout', { method: 'POST', token: p.token });
    await new Promise((r) => setTimeout(r, 1100));
    await t.prisma.systemPrisma.otpCode.deleteMany({ where: { email: p.email } });
    await t.api('/api/auth/patient/send-otp', { method: 'POST', body: { email: p.email } });
    const v = await t.api('/api/auth/patient/verify-otp', { method: 'POST', body: { email: p.email, otpCode: t.otp(p.email) } });
    const token = await emulatorSignIn('accounts:signInWithCustomToken', { token: v.data.token });
    assert.equal((await t.api('/api/auth/me', { token })).status, 200);
  });
});

describe('password reset', () => {
  test('a doctor resets their password with an emailed code; old sessions are signed out', async () => {
    const doc = await t.registerDoctor();
    await new Promise((r) => setTimeout(r, 1100)); // token must predate the revocation second
    const forgot = await t.api('/api/auth/password/forgot', { method: 'POST', body: { email: doc.email } });
    assert.equal(forgot.status, 200);
    assert.doesNotMatch(JSON.stringify(forgot.json), /\d{6}/);
    const r = await t.api('/api/auth/password/reset', { method: 'POST', body: { email: doc.email, otpCode: t.otp(doc.email), newPassword: 'NewPassw0rd' } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal((await t.api('/api/auth/me', { token: doc.token })).status, 401, 'old session revoked');
    await assert.rejects(emulatorSignIn('accounts:signInWithPassword', { email: doc.email, password: doc.password }));
    const fresh = await emulatorSignIn('accounts:signInWithPassword', { email: doc.email, password: 'NewPassw0rd' });
    assert.equal((await t.api('/api/auth/me', { token: fresh })).status, 200);
  });

  test('unknown emails and patients get the same response and no code', async () => {
    const p = await t.registerPatient();
    const before = t.outbox.length;
    for (const email of [`${unique()}@example.com`, p.email]) {
      const r = await t.api('/api/auth/password/forgot', { method: 'POST', body: { email } });
      assert.equal(r.status, 200);
      assert.match(r.json.message, /If an account exists/);
    }
    assert.equal(t.outbox.length, before, 'no codes sent');
  });

  test('wrong or reused codes and weak passwords are rejected', async () => {
    const doc = await t.registerDoctor();
    await t.api('/api/auth/password/forgot', { method: 'POST', body: { email: doc.email } });
    const code = t.otp(doc.email);
    const wrong = code === '000000' ? '111111' : '000000';
    assert.equal((await t.api('/api/auth/password/reset', { method: 'POST', body: { email: doc.email, otpCode: code, newPassword: 'weak' } })).status, 400);
    assert.equal((await t.api('/api/auth/password/reset', { method: 'POST', body: { email: doc.email, otpCode: wrong, newPassword: 'Strong1Pass' } })).status, 400);
    assert.equal((await t.api('/api/auth/password/reset', { method: 'POST', body: { email: doc.email, otpCode: code, newPassword: 'Strong1Pass' } })).status, 200);
    assert.equal((await t.api('/api/auth/password/reset', { method: 'POST', body: { email: doc.email, otpCode: code, newPassword: 'Other1Pass' } })).status, 400, 'single use');
  });

  test('a repeated request within the cooldown is not revealed', async () => {
    const doc = await t.registerDoctor();
    await t.api('/api/auth/password/forgot', { method: 'POST', body: { email: doc.email } });
    const again = await t.api('/api/auth/password/forgot', { method: 'POST', body: { email: doc.email } });
    assert.equal(again.status, 200, 'no 429 that would confirm the account exists');
  });
});
