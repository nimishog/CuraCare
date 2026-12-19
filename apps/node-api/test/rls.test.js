// Row-level security: proves isolation is enforced by Postgres itself, using
// the same unprivileged role the API connects as, independent of route code.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { startTestApi } from './support/helpers.js';

let t;
let db;
let alice;
let bob;
let aliceSession;

const asContext = async (ctx, sql, params = []) => {
  await db.query('BEGIN');
  try {
    await db.query(
      `SELECT set_config('app.role', $1, true), set_config('app.user_id', $2, true), set_config('app.patient_id', $3, true)`,
      [ctx.role ?? '', ctx.userId ?? '', ctx.patientId ?? ''],
    );
    return (await db.query(sql, params)).rows;
  } finally {
    await db.query('ROLLBACK');
  }
};

before(async () => {
  t = await startTestApi();
  db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();

  const admin = await t.createAdmin();
  const { hospital } = await t.createFacility(admin.token);
  alice = await t.registerPatient({ name: 'Alice RLS' });
  bob = await t.registerPatient({ name: 'Bob RLS' });
  const s = await t.api('/api/citizen/sessions', { method: 'POST', token: alice.token, body: { hospitalId: hospital.id } });
  aliceSession = s.data.session;
});

after(async () => {
  await db.end();
  await t.close();
});

const profileId = async (email) =>
  (await t.prisma.systemPrisma.patientProfile.findUnique({ where: { email } })).id;

describe('database-level isolation (curacare_app role)', () => {
  test('the app role is not a superuser and cannot bypass RLS', async () => {
    const [role] = (await db.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user')).rows;
    assert.equal(role.rolsuper, false);
    assert.equal(role.rolbypassrls, false);
  });

  test('without a context, patient data is invisible', async () => {
    const rows = await asContext({}, 'SELECT COUNT(*)::int AS n FROM "PatientProfile"');
    assert.equal(rows[0].n, 0);
    const otp = await asContext({}, 'SELECT COUNT(*)::int AS n FROM "OtpCode"');
    assert.equal(otp[0].n, 0);
  });

  test('a patient sees only their own profile, sessions and questions', async () => {
    const aliceId = await profileId(alice.email);
    const ctx = { role: 'patient', patientId: aliceId, userId: alice.user.id };
    const profiles = await asContext(ctx, 'SELECT "fullName" FROM "PatientProfile"');
    assert.deepEqual(profiles.map((p) => p.fullName), ['Alice RLS']);

    const sessions = await asContext(ctx, 'SELECT id FROM "IntakeSession"');
    assert.deepEqual(sessions.map((s) => s.id), [aliceSession.id]);

    const questions = await asContext(ctx, 'SELECT COUNT(*)::int AS n FROM "SessionQuestion"');
    assert.equal(questions[0].n, 1);
  });

  test("a patient cannot read or modify another patient's rows", async () => {
    const bobCtx = { role: 'patient', patientId: await profileId(bob.email), userId: bob.user.id };
    const seen = await asContext(bobCtx, 'SELECT id FROM "IntakeSession" WHERE id = $1', [aliceSession.id]);
    assert.equal(seen.length, 0);
    const updated = await asContext(bobCtx, `UPDATE "PatientProfile" SET "fullName" = 'hacked' WHERE email = $1 RETURNING id`, [alice.email]);
    assert.equal(updated.length, 0);
  });

  test('a patient cannot insert rows for someone else', async () => {
    const bobCtx = { role: 'patient', patientId: await profileId(bob.email), userId: bob.user.id };
    await assert.rejects(
      asContext(bobCtx, `INSERT INTO "IntakeSession" (id, "patientId", "updatedAt") VALUES (gen_random_uuid()::text, $1, NOW())`, [await profileId(alice.email)]),
      /row-level security/,
    );
  });

  test('admins can read for analytics but cannot write patient data', async () => {
    const n = await asContext({ role: 'admin' }, 'SELECT COUNT(*)::int AS n FROM "PatientProfile"');
    assert.ok(n[0].n >= 2);
    const updated = await asContext({ role: 'admin' }, `UPDATE "PatientProfile" SET "fullName" = 'x' RETURNING id`);
    assert.equal(updated.length, 0);
  });

  test('internal tables are only visible to the system context', async () => {
    const asPatient = await asContext({ role: 'patient', patientId: await profileId(alice.email) }, 'SELECT COUNT(*)::int AS n FROM "OtpCode"');
    assert.equal(asPatient[0].n, 0);
    const asSystem = await asContext({ role: 'system' }, 'SELECT COUNT(*)::int AS n FROM "OtpCode"');
    assert.ok(asSystem[0].n > 0);
  });

  test('the session-lookup function restores the caller\'s RLS context', async () => {
    const pid = await profileId(alice.email);
    const rows = await asContext({ role: 'patient', patientId: pid }, `
      SELECT (SELECT COUNT(*) FROM app_auth_session('no-such-hash'))::int AS found,
             current_setting('app.role', true) AS role_after,
             (SELECT COUNT(*) FROM "AuthSession")::int AS sessions_visible`);
    assert.deepEqual(rows[0], { found: 0, role_after: 'patient', sessions_visible: 0 });
  });

  test('sign-in sessions are invisible to every role except system', async () => {
    const pid = await profileId(alice.email);
    for (const ctx of [{ role: 'patient', patientId: pid }, { role: 'doctor' }, { role: 'admin' }, { role: 'hospital_admin' }]) {
      const rows = await asContext(ctx, 'SELECT COUNT(*)::int AS n FROM "AuthSession"');
      assert.equal(rows[0].n, 0, `${ctx.role} must not see sessions`);
    }
    const asSystem = await asContext({ role: 'system' }, 'SELECT COUNT(*)::int AS n FROM "AuthSession"');
    assert.ok(asSystem[0].n > 0);
  });
});

describe('API-level isolation', () => {
  test("another patient can't even tell someone else's session exists", async () => {
    // RLS hides the row, so the API answers 404 rather than 403.
    const r = await t.api(`/api/citizen/sessions/${aliceSession.id}`, { token: bob.token });
    assert.equal(r.status, 404);
  });

  test('patients cannot call provider or admin APIs', async () => {
    assert.equal((await t.api('/api/provider/sessions', { token: alice.token })).status, 403);
    assert.equal((await t.api('/api/admin/analytics/overview', { token: alice.token })).status, 403);
  });

  test("another patient cannot subscribe to someone else's live session", async () => {
    const intruder = t.socket(bob.token, { sessionIds: [aliceSession.id] });
    await intruder.ready;
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(intruder.replies.some((m) => m.type === 'error' && /Not authorized/.test(m.message)));
    intruder.close();
  });
});
