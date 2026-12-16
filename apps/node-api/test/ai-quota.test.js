// Daily AI limits: per user (patients and doctors) and for the whole platform.
// Counted in Postgres, so they hold across Lambda instances.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApi } from './support/helpers.js';

let t;
let env;
let saved;

before(async () => {
  t = await startTestApi();
  env = (await import('../src/config/env.js')).default; // the same instance the app uses
  saved = { ...env.ai };
});

after(async () => {
  Object.assign(env.ai, saved);
  await t.close();
});

const chat = (token) => t.api('/api/citizen/chat', { method: 'POST', token, body: { message: 'What did I get?' } });

describe('AI daily limits', () => {
  test('a patient gets a 429 with Retry-After once over their daily limit', async () => {
    env.ai.dailyLimitPatient = 2;
    const p = await t.registerPatient();
    assert.equal((await chat(p.token)).status, 200);
    assert.equal((await chat(p.token)).status, 200);
    const over = await chat(p.token);
    assert.equal(over.status, 429);
    assert.match(over.json.message, /today's limit of 2 AI requests/);
    const retryAfter = Number(over.headers.get('retry-after'));
    assert.ok(retryAfter > 0 && retryAfter <= 86400, `Retry-After until midnight UTC, got ${retryAfter}`);
    // Another patient is unaffected.
    assert.equal((await chat((await t.registerPatient()).token)).status, 200);
  });

  test('check-in answers count too, and doctors have their own limit', async () => {
    env.ai.dailyLimitPatient = 1;
    env.ai.dailyLimitDoctor = 1;
    const admin = await t.createAdmin();
    const { hospital, department } = await t.createFacility(admin.token);
    const doctor = await t.registerDoctor({ hospitalId: hospital.id, departmentId: department.id });
    const p = await t.registerPatient();
    const s = await t.api('/api/citizen/sessions', { method: 'POST', token: p.token, body: { hospitalId: hospital.id, departmentId: department.id } });
    const answer = await t.api(`/api/citizen/sessions/${s.data.session.id}/answer`, { method: 'POST', token: p.token, body: { answer: 'Headache since morning', questionNumber: 1 } });
    assert.equal(answer.status, 200);
    assert.equal((await chat(p.token)).status, 429, 'the answer used the one allowed request');

    const profile = await t.prisma.systemPrisma.patientProfile.findUnique({ where: { email: p.email } });
    await t.api('/api/provider/patients/walk-in', { method: 'POST', token: doctor.token, body: { patientId: p.user.P_ID, dateOfBirth: '1990-05-17' } });
    const ask = (msg) => t.api(`/api/provider/patients/${profile.id}/ask`, { method: 'POST', token: doctor.token, body: { message: msg } });
    assert.equal((await ask('Summary?')).status, 200);
    assert.equal((await ask('Again?')).status, 429);
  });

  test('the platform-wide limit stops everyone with a 503', async () => {
    env.ai.dailyLimitPatient = 100;
    const day = new Date(new Date().toISOString().slice(0, 10));
    const row = await t.prisma.systemPrisma.aiUsage.findUnique({ where: { key_day: { key: 'total', day } } });
    env.ai.dailyLimitTotal = (row?.count ?? 0) + 1;
    const p = await t.registerPatient();
    assert.equal((await chat(p.token)).status, 200, 'the last allowed request');
    const stopped = await chat(p.token);
    assert.equal(stopped.status, 503);
    assert.match(stopped.json.message, /daily limit/);
    assert.ok(Number(stopped.headers.get('retry-after')) > 0);
  });

  test('requests without AI are not limited', async () => {
    env.ai.dailyLimitPatient = 0;
    const p = await t.registerPatient();
    assert.equal((await t.api('/api/citizen/history', { token: p.token })).status, 200);
  });
});
