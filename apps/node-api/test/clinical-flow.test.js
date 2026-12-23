// End-to-end clinical flow through the API with the stub AI service:
// intake -> doctor review -> medical record -> RAG; emergencies and escalation.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { eventually, startTestApi } from './support/helpers.js';

let t;
let facility;
let docA;
let docB;
let patient;

before(async () => {
  t = await startTestApi();
  const admin = await t.createAdmin();
  facility = await t.createFacility(admin.token);
  docA = await t.registerDoctor({ hospitalId: facility.hospital.id, departmentId: facility.department.id, name: 'Dr A' });
  docB = await t.registerDoctor({ hospitalId: facility.hospital.id, departmentId: facility.department.id, name: 'Dr B' });
  patient = await t.registerPatient({ name: 'Flow Patient' });
});

after(async () => { await t.close(); });

const startSession = (token, extra = {}) =>
  t.api('/api/citizen/sessions', {
    method: 'POST',
    token,
    body: { hospitalId: facility.hospital.id, departmentId: facility.department.id, ...extra },
  });

const doctorFor = (session) => [docA, docB].find((d) => d.D_ID === session.doctor?.doctorId);

describe('intake questionnaire', () => {
  let session;
  let doctor;
  let doctorSocket;

  test('starting a session returns the opening question and assigns a doctor', async () => {
    const r = await startSession(patient.token);
    assert.equal(r.status, 201);
    session = r.data.session;
    assert.equal(r.data.currentQuestion.questionNumber, 1);
    doctor = doctorFor(session);
    assert.ok(doctor, 'auto-assigned to one of the hospital doctors');
    doctorSocket = t.socket(doctor.token);
    await doctorSocket.ready;
  });

  test('answers must be for the current question', async () => {
    const r = await t.api(`/api/citizen/sessions/${session.id}/answer`, { method: 'POST', token: patient.token, body: { answer: 'x', questionNumber: 7 } });
    assert.equal(r.status, 409);
  });

  test('the AI follow-up loop runs until the intake is complete', async () => {
    let q = 1;
    let result;
    const answers = ['Burning stomach pain for 3 days, worse after meals', 'Mild', 'Moderate', 'Mild'];
    for (const answer of answers) {
      const r = await t.api(`/api/citizen/sessions/${session.id}/answer`, { method: 'POST', token: patient.token, body: { answer, questionNumber: q } });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      result = r.data;
      if (result.isComplete) break;
      q = result.nextQuestion.questionNumber;
      assert.deepEqual(result.nextQuestion.options, ['Mild', 'Moderate', 'Severe'], 'a severity scale has no "None of these"');
    }
    assert.equal(result.isComplete, true);
    assert.equal(result.emergency, false);

    // conversation history and previous structured data are sent to the AI
    const last = t.ai.calls.filter((c) => c.path === '/api/v1/intake/process').at(-1).body;
    assert.equal(last.conversation_history.length, 3);
    assert.ok(last.previous_structured_data?.chief_complaint);

    const status = await t.api(`/api/citizen/sessions/${session.id}/status`, { token: patient.token });
    assert.equal(status.data.session.status, 'COMPLETED');
  });

  test('the assigned doctor is notified in real time', async () => {
    const ev = await eventually(() => doctorSocket.events.find((e) => e.event === 'session_ready' && e.data.sessionId === session.id));
    assert.ok(ev);
  });

  test('only the assigned doctor can open the session', async () => {
    const other = doctor === docA ? docB : docA;
    // Row-level security hides it entirely: the other doctor can't tell it exists.
    assert.equal((await t.api(`/api/provider/sessions/${session.id}`, { token: other.token })).status, 404);
    const r = await t.api(`/api/provider/sessions/${session.id}`, { token: doctor.token });
    assert.equal(r.status, 200);
    assert.ok(r.data.session.structuredAiData.chief_complaint);
    assert.doesNotMatch(JSON.stringify(r.json), /passwordHash|tokenHash/);
  });

  test('verifying creates an embedded medical record and closes the session', async () => {
    const r = await t.api(`/api/provider/sessions/${session.id}/verify`, {
      method: 'POST',
      token: doctor.token,
      body: { diagnosis: 'Gastritis', treatment: 'Avoid spicy food', prescription: [{ medicine: 'Pantoprazole 40mg', dosage: '1 tablet', timing: 'Before breakfast' }] },
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const [row] = await t.prisma.systemPrisma.tx((tx) => tx.$queryRaw`
      SELECT "embedding" IS NOT NULL AS embedded FROM "MedicalRecord" WHERE id = ${r.data.record.id}`);
    assert.equal(row.embedded, true);
    assert.equal((await t.api(`/api/provider/sessions/${session.id}/verify`, { method: 'POST', token: doctor.token, body: {} })).status, 400);
    doctorSocket.close();
  });
});

describe('records and RAG', () => {
  test('a doctor adds a walk-in patient, then finds them and logs a visit', async () => {
    const walkIn = await t.api('/api/provider/patients/walk-in', {
      method: 'POST', token: docB.token, body: { patientId: patient.user.P_ID, dateOfBirth: '1990-05-17' },
    });
    assert.equal(walkIn.status, 200, JSON.stringify(walkIn.json));
    const search = await t.api(`/api/provider/patients?q=${patient.user.P_ID}`, { token: docB.token });
    assert.equal(search.data.patients.length, 1);
    const id = search.data.patients[0].id;
    const r = await t.api(`/api/provider/patients/${id}/records`, {
      method: 'POST',
      token: docB.token,
      body: { hospitalId: facility.hospital.id, diagnosis: 'Allergic rhinitis', notes: 'Allergic to penicillin', prescription: [{ medicine: 'Cetirizine 10mg', timing: 'At night' }] },
    });
    assert.equal(r.status, 201, JSON.stringify(r.json));
  });

  test('doctors can only log visits at hospitals they work at', async () => {
    const admin = await t.createAdmin();
    const elsewhere = await t.createFacility(admin.token);
    const id = (await t.api(`/api/provider/patients?q=${patient.user.P_ID}`, { token: docB.token })).data.patients[0].id;
    const r = await t.api(`/api/provider/patients/${id}/records`, { method: 'POST', token: docB.token, body: { hospitalId: elsewhere.hospital.id, diagnosis: 'x' } });
    assert.equal(r.status, 403);
  });

  test('the citizen history shows both visits, newest first', async () => {
    const r = await t.api('/api/citizen/history', { token: patient.token });
    assert.deepEqual(r.data.records.map((x) => x.diagnosis), ['Allergic rhinitis', 'Gastritis']);
  });

  test('the assistant answers from retrieved records with citations', async () => {
    const r = await t.api('/api/citizen/chat', { method: 'POST', token: patient.token, body: { message: 'What did I get for my stomach gastritis?' } });
    assert.equal(r.status, 200);
    assert.match(r.data.answer, /Pantoprazole/);
    assert.ok(r.data.sources.length > 0);
    // retrieval ranked the gastritis visit first
    const contexts = t.ai.calls.filter((c) => c.path === '/api/v1/rag/answer').at(-1).body.contexts;
    assert.match(contexts[0].text, /Gastritis/);
  });

  test("RAG never retrieves another patient's records", async () => {
    const stranger = await t.registerPatient({ name: 'Stranger' });
    const r = await t.api('/api/citizen/chat', { method: 'POST', token: stranger.token, body: { message: 'What did I get for gastritis?' } });
    assert.equal(r.data.sources.length, 0);
    assert.doesNotMatch(r.data.answer, /Pantoprazole/);
  });
});

describe('emergencies', () => {
  let alertId;
  let session;
  let assigned;

  test('red-flag answers stop the intake and alert the doctor and hospital', async () => {
    const p = await t.registerPatient({ name: 'Emergency Patient' });
    const s = await startSession(p.token, { language: 'hi' });
    session = s.data.session;
    assert.match(s.data.currentQuestion.question, /[ऀ-ॿ]/, 'opening question in Hindi');
    assigned = doctorFor(session);
    const other = assigned === docA ? docB : docA;
    const sockets = [t.socket(assigned.token), t.socket(other.token)];
    await Promise.all(sockets.map((x) => x.ready));

    const r = await t.api(`/api/citizen/sessions/${session.id}/answer`, { method: 'POST', token: p.token, body: { answer: 'I have chest pain and shortness of breath', questionNumber: 1 } });
    assert.equal(r.data.emergency, true);

    // nobody is assigned automatically: every doctor at the hospital hears about it
    for (const sock of sockets) {
      const ev = await eventually(() => sock.events.find((e) => e.event === 'emergency_alert' && e.data.sessionId === session.id));
      assert.equal(ev.data.doctorId, null);
      alertId = ev.data.alertId;
    }
    sockets.forEach((x) => x.close());
    const st = await t.api(`/api/citizen/sessions/${session.id}/status`, { token: p.token });
    assert.equal(st.data.session.status, 'ESCALATED');
  });

  test('an unanswered alert is escalated once, to everyone again, without picking a doctor', async () => {
    const { escalateAlert } = await import('../src/services/escalationService.js');
    assert.equal(await escalateAlert(alertId), true);
    assert.equal(await escalateAlert(alertId), false, 'idempotent');
    const alert = await t.prisma.systemPrisma.emergencyAlert.findUnique({ where: { id: alertId } });
    assert.ok(alert.escalatedAt);
    assert.equal(alert.doctorId, null);
    const s = await t.prisma.systemPrisma.intakeSession.findUnique({ where: { id: session.id } });
    assert.equal(s.doctorId, assigned.profile.id, 'the check-in keeps its doctor');
  });

  test('a doctor acknowledges the alert over the WebSocket; repeats are rejected', async () => {
    const newDoctor = [docA, docB].find((d) => d !== assigned);
    const sock = t.socket(newDoctor.token);
    await sock.ready;
    sock.send({ action: 'ack_emergency', alertId, actionTaken: 'Sent to ER' });
    assert.ok(await eventually(() => sock.replies.find((m) => m.type === 'ack_ok')));
    const again = await t.api(`/api/provider/alerts/${alertId}/acknowledge`, { method: 'POST', token: newDoctor.token, body: { actionTaken: 'again' } });
    assert.equal(again.status, 400);
    sock.close();
  });
});
