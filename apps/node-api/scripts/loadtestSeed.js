// Creates load-test accounts and data for the k6 tests in /loadtest, and writes
// their session tokens to loadtest/.data/users.json (git-ignored).
//
//   npm run loadtest:seed -- [--patients 10000] [--doctors 50] [--hours 12] [--yes]
//
// Everything is isolated and removable:
//   - a dedicated hospital and department named LOADTEST_NAME,
//   - users whose loginId starts with "LT_" and emails at loadtest.invalid
//     (a reserved domain: no email can ever be sent to them),
//   - sessions that expire after --hours (default 12).
// Remove it all with `npm run loadtest:cleanup`.
//
// The token file signs in as these accounts. Load-test doctors are real,
// active doctors, so treat the file like a password and delete it after the test.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import env from '../src/config/env.js';
import { systemPrisma as db, basePrisma } from '../src/config/prisma.js';

const LOADTEST_NAME = 'Load Test (k6) - do not use';
const LOGIN_PREFIX = 'LT_';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const PATIENTS = opt('patients', 10_000);
const DOCTORS = opt('doctors', 50);
const HOURS = opt('hours', 12);
const RECORDS_PER_PATIENT = 3;
const QUEUE_PER_DOCTOR = 20;
const UNASSIGNED = 100;

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const outFile = join(root, 'loadtest', '.data', 'users.json');

const dbHost = new URL(env.databaseUrl).hostname;
const isLocal = ['localhost', '127.0.0.1', 'postgres'].includes(dbHost);
if (!isLocal && !args.includes('--yes')) {
  console.error(`Target database: ${dbHost}\nThis creates ${PATIENTS} patients and ${DOCTORS} doctors there. Re-run with --yes to continue.`);
  process.exit(1);
}

const pad = (n, w = 5) => String(n).padStart(w, '0');
const hashToken = (t) => createHash('sha256').update(t).digest('hex');
const newToken = () => `cc_${randomBytes(32).toString('base64url')}`;
const pick = (arr, i) => arr[i % arr.length];

async function insert(model, rows, size = 2000) {
  for (let i = 0; i < rows.length; i += size) {
    await db[model].createMany({ data: rows.slice(i, i + size) });
  }
}

const DIAGNOSES = [
  ['Viral fever', 'Paracetamol 500mg when needed, fluids, rest', [{ medicine: 'Paracetamol', dosage: '500mg', timing: 'every 6 hours if fever' }]],
  ['Acute gastritis', 'Avoid spicy food; antacid before meals', [{ medicine: 'Pantoprazole', dosage: '40mg', timing: 'before breakfast' }]],
  ['Seasonal allergic rhinitis', 'Antihistamine at night for 10 days', [{ medicine: 'Cetirizine', dosage: '10mg', timing: 'at night' }]],
  ['Type 2 diabetes follow-up', 'Continue metformin, HbA1c in 3 months', [{ medicine: 'Metformin', dosage: '500mg', timing: 'twice daily after meals' }]],
  ['Lower back strain', 'Physiotherapy exercises, warm compress', [{ medicine: 'Ibuprofen', dosage: '400mg', timing: 'after meals for 5 days' }]],
];
const COMPLAINTS = ['Fever and body ache for 2 days', 'Burning stomach pain after meals', 'Sneezing and runny nose', 'Headache since morning', 'Cough for one week'];

async function main() {
  const started = Date.now();
  const existing = await db.user.count({ where: { loginId: { startsWith: LOGIN_PREFIX } } });
  if (existing) {
    console.error(`${existing} load-test users already exist. Run \`npm run loadtest:cleanup\` first.`);
    process.exitCode = 1;
    return;
  }

  console.log(`Seeding on ${dbHost}: ${PATIENTS} patients, ${DOCTORS} doctors, sessions valid for ${HOURS}h`);
  const expiresAt = new Date(Date.now() + HOURS * 3_600_000);

  const hospital = await db.hospital.create({ data: { name: LOADTEST_NAME, address: 'Synthetic data for load testing', city: 'Nowhere' } });
  const department = await db.department.create({ data: { name: LOADTEST_NAME, description: 'Synthetic data for load testing' } });
  await db.hospitalDepartment.create({ data: { hospitalId: hospital.id, departmentId: department.id } });

  const users = [];
  const sessions = [];
  const out = { createdAt: new Date().toISOString(), expiresAt: expiresAt.toISOString(), hospitalId: hospital.id, departmentId: department.id, patients: [], doctors: [], hospitalAdmins: [] };

  const addSession = (userId) => {
    const token = newToken();
    sessions.push({ id: randomUUID(), tokenHash: hashToken(token), userId, expiresAt });
    return token;
  };

  // Doctors (active, only at the load-test hospital and department)
  const doctorProfiles = [];
  for (let i = 1; i <= DOCTORS; i++) {
    const userId = randomUUID();
    const loginId = `${LOGIN_PREFIX}D_${pad(i)}`;
    const email = `lt-doctor-${pad(i)}@loadtest.invalid`;
    users.push({ id: userId, loginId, role: 'DOCTOR', email, emailVerified: true });
    doctorProfiles.push({ id: randomUUID(), userId, doctorId: loginId, fullName: `Load Doctor ${i}`, email, specialization: 'General Medicine', isActive: true });
    out.doctors.push({ token: addSession(userId), id: doctorProfiles.at(-1).id });
  }

  // Patients
  const patientProfiles = [];
  for (let i = 1; i <= PATIENTS; i++) {
    const userId = randomUUID();
    const loginId = `${LOGIN_PREFIX}P_${pad(i, 6)}`;
    users.push({ id: userId, loginId, role: 'PATIENT', emailVerified: true });
    patientProfiles.push({
      id: randomUUID(), userId, patientId: loginId, fullName: `Load Patient ${i}`,
      email: `lt-patient-${pad(i, 6)}@loadtest.invalid`, dateOfBirth: new Date(1950 + (i % 55), i % 12, 1 + (i % 28)),
    });
    out.patients.push({ token: addSession(userId), id: patientProfiles.at(-1).id });
  }

  // Hospital admin of the load-test hospital
  const adminUserId = randomUUID();
  users.push({ id: adminUserId, loginId: `${LOGIN_PREFIX}H_00001`, role: 'HOSPITAL_ADMIN', email: 'lt-hospital-admin@loadtest.invalid', emailVerified: true });
  out.hospitalAdmins.push({ token: addSession(adminUserId) });

  await insert('user', users);
  await insert('doctorProfile', doctorProfiles);
  await insert('patientProfile', patientProfiles);
  await db.hospitalAdminProfile.create({ data: { userId: adminUserId, hospitalId: hospital.id, fullName: 'Load Test Hospital Admin', email: 'lt-hospital-admin@loadtest.invalid' } });
  await insert('hospitalDoctor', doctorProfiles.map((d) => ({ hospitalId: hospital.id, doctorId: d.id })));
  await insert('doctorDepartment', doctorProfiles.map((d) => ({ doctorId: d.id, departmentId: department.id })));
  await insert('patientHospital', patientProfiles.map((p) => ({ patientId: p.id, hospitalId: hospital.id })));
  await insert('authSession', sessions);
  console.log(`  accounts and ${sessions.length} sessions`);

  // Medical history (no embeddings: the RAG assistant is not part of the read test).
  // Writing a record makes the patient one of that doctor's patients (a database
  // trigger adds the DoctorPatient row); the k6 doctors open only their own.
  const records = [];
  const related = doctorProfiles.map(() => []);
  const visibleToFirst = new Set(); // everything doctors[0] may see, to pick a stranger for the smoke test
  patientProfiles.forEach((p, i) => {
    for (let r = 0; r < RECORDS_PER_PATIENT; r++) {
      const [diagnosis, treatment, prescription] = pick(DIAGNOSES, i + r);
      const d = (i + r) % doctorProfiles.length;
      if (related[d].length < 200) related[d].push({ id: p.id, name: p.fullName });
      if (d === 0) visibleToFirst.add(p.id);
      records.push({
        patientId: p.id, doctorId: doctorProfiles[d].id, hospitalId: hospital.id,
        diagnosis, treatment, prescription, notes: 'Synthetic load-test record',
        visitDate: new Date(Date.now() - (30 + ((i * 7 + r * 90) % 700)) * 86_400_000),
      });
    }
  });
  await insert('medicalRecord', records);
  out.doctors.forEach((d, i) => { d.patients = related[i]; });
  console.log(`  ${records.length} medical records`);

  // Review queues: completed intakes assigned to each doctor, plus an unassigned pool
  const intake = (i, doctorId) => ({
    patientId: pick(patientProfiles, i).id, doctorId, hospitalId: hospital.id, departmentId: department.id, status: 'COMPLETED',
    rawTranscript: 'Q1: Please describe your main health problem.\nA1: Synthetic answer.',
    structuredAiData: {
      chief_complaint: pick(COMPLAINTS, i), symptoms: [{ name: pick(COMPLAINTS, i), duration: '2 days', severity: 'mild' }],
      history_present_illness: 'Synthetic', past_medical_history: [], medications: [], allergies: [], red_flags: [],
      clinical_summary: 'Synthetic intake for load testing.', suggested_specialty: 'General Medicine',
    },
  });
  const queue = [];
  doctorProfiles.forEach((d, di) => { for (let q = 0; q < QUEUE_PER_DOCTOR; q++) queue.push(intake(di * QUEUE_PER_DOCTOR + q, d.id)); });
  for (let u = 0; u < UNASSIGNED; u++) queue.push(intake(PATIENTS - 1 - u, null));
  queue.filter((s) => s.doctorId === doctorProfiles[0].id || s.doctorId === null).forEach((s) => visibleToFirst.add(s.patientId));
  out.doctors[0].stranger = patientProfiles.find((p) => !visibleToFirst.has(p.id))?.id ?? null;
  await insert('intakeSession', queue);
  console.log(`  ${queue.length} intake sessions in review queues`);

  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, JSON.stringify(out), { mode: 0o600 });
  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s. Tokens: ${outFile} (expires ${out.expiresAt}).`);
  console.log('Treat this file like a password. Remove everything afterwards with: npm run loadtest:cleanup');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => basePrisma.$disconnect());
