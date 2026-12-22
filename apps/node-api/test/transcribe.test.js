import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApi } from './support/helpers.js';

// Spoken answers: POST /api/citizen/sessions/:id/transcribe with the recording
// as the body. The stub AI "hears" a fixed sentence per language, and a body
// containing "SILENCE" as nothing.

let t;
let facility;

before(async () => {
  t = await startTestApi();
  const admin = await t.createAdmin();
  facility = await t.createFacility(admin.token);
});

after(async () => { await t.close(); });

const startSession = async (token, language = 'en') => {
  const r = await t.api('/api/citizen/sessions', {
    method: 'POST', token, body: { hospitalId: facility.hospital.id, departmentId: facility.department.id, language },
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.data.session ?? r.data;
};

const recording = (bytes = 'webm-opus-bytes') => Buffer.from(bytes);

const transcribe = (sessionId, token, { body = recording(), type = 'audio/webm;codecs=opus' } = {}) =>
  t.api(`/api/citizen/sessions/${sessionId}/transcribe`, { method: 'POST', token, raw: body, headers: { 'Content-Type': type } });

const usageToday = async (email) => {
  const db = t.prisma.systemPrisma;
  const { userId } = await db.patientProfile.findUnique({ where: { email }, select: { userId: true } });
  const day = new Date(new Date().toISOString().slice(0, 10));
  const row = await db.aiUsage.findUnique({ where: { key_day: { key: `user:${userId}`, day } } });
  return row?.count ?? 0;
};

describe('spoken answers', () => {
  test('a patient gets the text of their recording, in the check-in language', async () => {
    const p = await t.registerPatient();
    const session = await startSession(p.token, 'hi');
    const before = t.ai.calls.length;

    const r = await transcribe(session.id, p.token);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.data.text, 'मुझे कल से बुखार है');

    const call = t.ai.calls.slice(before).find((c) => c.path === '/api/v1/audio/transcribe');
    assert.equal(call.body.language, 'hi');
    assert.equal(call.body.fileType, 'audio/webm');
  });

  test("transcribing records nothing: the patient still sends the answer themselves", async () => {
    const p = await t.registerPatient();
    const session = await startSession(p.token);
    await transcribe(session.id, p.token);
    const questions = await t.prisma.systemPrisma.sessionQuestion.findMany({ where: { sessionId: session.id } });
    assert.ok(questions.every((q) => q.answer === null));
  });

  test('silence comes back as empty text', async () => {
    const p = await t.registerPatient();
    const session = await startSession(p.token);
    const r = await transcribe(session.id, p.token, { body: recording('SILENCE') });
    assert.equal(r.status, 200);
    assert.equal(r.data.text, '');
  });

  test("Safari's MP4 recordings are accepted too", async () => {
    const p = await t.registerPatient();
    const session = await startSession(p.token);
    const before = t.ai.calls.length;
    assert.equal((await transcribe(session.id, p.token, { type: 'audio/mp4' })).status, 200);
    assert.equal(t.ai.calls.slice(before).find((c) => c.path === '/api/v1/audio/transcribe').body.fileType, 'audio/mp4');
  });

  test('counts toward the daily AI allowance, but a rejected upload does not', async () => {
    const p = await t.registerPatient();
    const session = await startSession(p.token);
    const start = await usageToday(p.email);

    assert.equal((await transcribe(session.id, p.token, { type: 'text/plain' })).status, 415);
    assert.equal((await transcribe(session.id, p.token, { body: Buffer.alloc(0) })).status, 400);
    assert.equal(await usageToday(p.email), start, 'refused uploads use no allowance');

    await transcribe(session.id, p.token);
    assert.equal(await usageToday(p.email), start + 1);
  });

  test('a recording over 3 MB is refused with a readable message', async () => {
    const p = await t.registerPatient();
    const session = await startSession(p.token);
    const r = await transcribe(session.id, p.token, { body: Buffer.alloc(3 * 1024 * 1024 + 1) });
    assert.equal(r.status, 413);
    assert.match(r.json.message, /90 seconds/);
  });

  test("only the session's own patient can use it, and only while it's in progress", async () => {
    const owner = await t.registerPatient();
    const other = await t.registerPatient();
    const doctor = await t.registerDoctor({ hospitalId: facility.hospital.id, departmentId: facility.department.id });
    const session = await startSession(owner.token);

    assert.equal((await transcribe(session.id, other.token)).status, 404);
    assert.equal((await transcribe(session.id, doctor.token)).status, 403);
    assert.equal((await transcribe(session.id, undefined)).status, 401);

    await t.prisma.systemPrisma.intakeSession.update({ where: { id: session.id }, data: { status: 'COMPLETED' } });
    assert.equal((await transcribe(session.id, owner.token)).status, 400);
  });
});
