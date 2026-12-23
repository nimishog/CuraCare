// Demo data for local development and screenshots. Idempotent.
// Usage: npm run seed:demo   (needs `npm run seed` first)
//
//   Admin     demo.admin@example.com    / Demo@1234   (admin portal, read-only; skipped with SEED_DEMO_ADMIN=false)
//   Hospital  demo.hospital@example.com / Demo@1234   (hospital panel, CuraCare City Hospital)
//   Doctor    demo.doctor@example.com   / Demo@1234   (provider portal, General Medicine)
//   Doctor    demo.gastro@example.com   / Demo@1234   (provider portal, Gastroenterology)
//   Patient   demo.patient@example.com  (citizen portal; sign in with an email code)
import { systemPrisma as prisma, basePrisma } from '../src/config/prisma.js';
import { createWithLoginId } from '../src/utils/idGenerator.js';
import { hashPassword } from '../src/utils/password.js';
import { embedRecord } from '../src/services/ragService.js';

const PASSWORD = 'Demo@1234';
const daysAgo = (d, h = 10) => new Date(Date.now() - d * 86_400_000 - h * 3_600_000);

// Staff accounts get the demo password only if they have none yet, so a
// password changed locally (via "Forgot password") is kept.
async function ensureUser({ email, role, prefix, profile }) {
  const isPatient = role === 'PATIENT';
  const profileModel = { DOCTOR: 'doctorProfile', PATIENT: 'patientProfile', HOSPITAL_ADMIN: 'hospitalAdminProfile' }[role];

  let existing = isPatient ? null : await prisma.user.findUnique({ where: { email } });
  if (!existing && profileModel) {
    const p = await prisma[profileModel].findUnique({ where: { email }, select: { userId: true } });
    if (p) existing = await prisma.user.findUnique({ where: { id: p.userId } });
  }
  if (existing) {
    if (!isPatient && !existing.passwordHash) {
      return prisma.user.update({ where: { id: existing.id }, data: { email, passwordHash: await hashPassword(PASSWORD) } });
    }
    return existing;
  }

  const passwordHash = isPatient ? undefined : await hashPassword(PASSWORD);
  return createWithLoginId(prefix, (loginId) =>
    prisma.user.create({
      data: {
        loginId,
        role,
        emailVerified: true,
        ...(!isPatient && { email, passwordHash }),
        ...(role === 'DOCTOR' && { doctorProfile: { create: { doctorId: loginId, email, ...profile } } }),
        ...(role === 'PATIENT' && { patientProfile: { create: { patientId: loginId, email, ...profile } } }),
        ...(role === 'HOSPITAL_ADMIN' && { hospitalAdminProfile: { create: { email, ...profile } } }),
      },
    }),
  );
}

const summary = (chief, specialty, summaryText, extra = {}) => ({
  symptoms: extra.symptoms ?? [],
  chief_complaint: chief,
  history_present_illness: extra.hpi ?? chief,
  past_medical_history: extra.pmh ?? [],
  medications: extra.meds ?? [],
  allergies: extra.allergies ?? [],
  red_flags: extra.redFlags ?? [],
  clinical_summary: summaryText,
  suggested_specialty: specialty,
});

// Dr. Rao's demo review queue: two patients awaiting review and one emergency.
async function seedDemoQueue({ patients, doctors, hospital, dept, only }) {
  const queue = [
    { p: 'arjun', status: 'COMPLETED', d: 0, h: 1, dep: 'General Medicine', data: summary('Fever and body ache for 2 days', 'General Medicine', 'Two days of fever up to 101°F with myalgia and mild sore throat. No breathlessness. Likely viral illness.', { symptoms: [{ name: 'Fever', duration: '2 days', severity: 'moderate' }, { name: 'Body ache', duration: '2 days', severity: 'mild' }], pmh: ['Type 2 diabetes (5 years)'], meds: ['Metformin 500mg twice daily'] }) },
    { p: 'lakshmi', status: 'ESCALATED', d: 0, h: 0, dep: 'General Medicine', alert: 'Critical symptoms detected: chest pain, shortness of breath', data: summary('Chest pain with breathlessness since 30 minutes', 'Cardiology', 'Acute central chest pain radiating to left arm with breathlessness and sweating. Emergency keywords detected; requires immediate assessment.', { symptoms: [{ name: 'Chest pain', duration: '30 minutes', severity: 'severe', body_location: 'Central chest' }], pmh: ['Hypertension'], redFlags: ['Chest pain', 'Shortness of breath'] }) },
    { p: 'rahul', status: 'COMPLETED', d: 0, h: 2, dep: 'General Medicine', data: summary('Itchy rash on forearms for 1 week', 'Dermatology', 'One week of itchy, red rash on both forearms after starting a new detergent. No fever or swelling. Possible contact dermatitis.', { symptoms: [{ name: 'Itchy rash', duration: '1 week', severity: 'mild', body_location: 'Forearms' }], allergies: ['Penicillin'] }) },
  ];
  for (const q of queue) {
    if (only && !only.includes(q.p)) continue;
    const s = await prisma.intakeSession.create({
      data: {
        patientId: patients[q.p].id, doctorId: doctors.gm.id, hospitalId: hospital.id, departmentId: dept[q.dep].id,
        status: q.status, structuredAiData: q.data, sourceLanguage: 'en',
        createdAt: daysAgo(q.d, q.h), updatedAt: daysAgo(q.d, q.h),
        rawTranscript: `Q1: Please describe your main health problem.\nA1: ${q.data.chief_complaint}`,
        questions: { create: [
          { questionNumber: 1, question: 'Please describe your main health problem in your own words. When did it start?', answer: q.data.chief_complaint, answeredAt: daysAgo(q.d, q.h) },
          { questionNumber: 2, question: 'How severe is it right now?', questionType: 'multiple_choice', options: ['Mild', 'Moderate', 'Severe'], answer: q.data.symptoms[0]?.severity ?? 'Mild', answeredAt: daysAgo(q.d, q.h) },
        ] },
      },
    });
    if (q.alert) {
      await prisma.emergencyAlert.create({ data: { sessionId: s.id, flaggedReason: q.alert, createdAt: daysAgo(q.d, q.h) } }); // unassigned: every doctor there sees it
    }
  }

}

// The demo emergency escalates 10 minutes after it is raised (by design), so
// every run puts it back: open, raised just now, not yet taken by any doctor
// (the check-in itself stays with Dr. Rao).
async function refreshDemoEmergency(patient, doctor) {
  const session = await prisma.intakeSession.findFirst({ where: { patientId: patient.id, status: { in: ['ESCALATED', 'VERIFIED'] }, alerts: { some: {} } } });
  if (!session) return;
  await prisma.intakeSession.update({ where: { id: session.id }, data: { doctorId: doctor.id, status: 'ESCALATED', updatedAt: new Date() } });
  await prisma.emergencyAlert.updateMany({
    where: { sessionId: session.id },
    data: { doctorId: null, resolved: false, resolvedAt: null, resolvedBy: null, actionTaken: null, acknowledgedAt: null, escalatedAt: null, createdAt: new Date() },
  });
}

async function main() {
  const hospital = await prisma.hospital.findFirst({ where: { name: 'CuraCare City Hospital', deletedAt: null } });
  if (!hospital) throw new Error('Run `npm run seed` first.');
  const dept = Object.fromEntries(
    (await prisma.department.findMany({ where: { name: { in: ['General Medicine', 'Gastroenterology'] } } })).map((d) => [d.name, d]),
  );

  // The demo platform admin's password is published, so it is read-only: it can
  // view every admin page, and the API refuses its changes. Create real admins
  // with `npm run create-admin`.
  if (process.env.SEED_DEMO_ADMIN !== 'false') {
    const demoAdmin = await ensureUser({ email: 'demo.admin@example.com', role: 'ADMIN', prefix: 'A' });
    await prisma.user.update({ where: { id: demoAdmin.id }, data: { readOnly: true } });
  }
  await ensureUser({ email: 'demo.hospital@example.com', role: 'HOSPITAL_ADMIN', prefix: 'H', profile: { fullName: 'Meera Kapoor', hospitalId: hospital.id } });

  const doctors = {};
  for (const [key, email, fullName, specialization, deptName] of [
    ['gm', 'demo.doctor@example.com', 'Ananya Rao', 'General Physician', 'General Medicine'],
    ['gi', 'demo.gastro@example.com', 'Vikram Iyer', 'Gastroenterologist', 'Gastroenterology'],
  ]) {
    const user = await ensureUser({ email, role: 'DOCTOR', prefix: 'D', profile: { fullName, specialization } });
    const profile = await prisma.doctorProfile.findUnique({ where: { userId: user.id } });
    await prisma.doctorProfile.update({ where: { id: profile.id }, data: { isActive: true } });
    await prisma.hospitalDoctor.upsert({
      where: { hospitalId_doctorId: { hospitalId: hospital.id, doctorId: profile.id } },
      create: { hospitalId: hospital.id, doctorId: profile.id },
      update: {},
    });
    await prisma.doctorDepartment.upsert({
      where: { doctorId_departmentId: { doctorId: profile.id, departmentId: dept[deptName].id } },
      create: { doctorId: profile.id, departmentId: dept[deptName].id },
      update: {},
    });
    doctors[key] = profile;
  }

  const patients = {};
  for (const [key, email, fullName, dob, bloodType] of [
    ['priya', 'demo.patient@example.com', 'Priya Sharma', '1988-03-14', 'B+'],
    ['arjun', 'demo.arjun@example.com', 'Arjun Mehta', '1975-11-02', 'O+'],
    ['lakshmi', 'demo.lakshmi@example.com', 'Lakshmi Nair', '1962-07-21', 'A-'],
    ['rahul', 'demo.rahul@example.com', 'Rahul Das', '1999-01-30', null],
  ]) {
    const user = await ensureUser({ email, role: 'PATIENT', prefix: 'P', profile: { fullName, dateOfBirth: new Date(dob), bloodType } });
    patients[key] = await prisma.patientProfile.findUnique({ where: { userId: user.id } });
    await prisma.patientHospital.upsert({
      where: { patientId_hospitalId: { patientId: patients[key].id, hospitalId: hospital.id } },
      create: { patientId: patients[key].id, hospitalId: hospital.id },
      update: {},
    });
  }

  if (await prisma.medicalRecord.count({ where: { patientId: patients.priya.id } })) {
    await refreshDemoEmergency(patients.lakshmi, doctors.gm);
    // Reviewing the demo patients empties Dr. Rao's queue; top it up with fresh check-ins
    // (existing records are left untouched).
    const waiting = await prisma.intakeSession.count({ where: { doctorId: doctors.gm.id, status: 'COMPLETED', deletedAt: null } });
    if (!waiting) {
      const fresh = { arjun: patients.arjun, rahul: patients.rahul };
      await seedDemoQueue({ patients: fresh, doctors, hospital, dept, only: ['arjun', 'rahul'] });
    }
    console.log('Demo clinical data already present; accounts and demo emergency refreshed.');
    return;
  }

  // ---- Priya: three past visits (embedded for RAG) ----
  const visits = [
    { d: 150, doc: 'gm', diagnosis: 'Viral upper respiratory infection', treatment: 'Rest, fluids, steam inhalation', prescription: [{ medicine: 'Paracetamol 650mg', dosage: '1 tablet', timing: 'Every 8 hours if fever' }], notes: 'Recovered within a week expected.' },
    { d: 62, doc: 'gm', diagnosis: 'Iron-deficiency anaemia', treatment: 'Oral iron for 3 months; diet counselling', prescription: [{ medicine: 'Ferrous sulphate 200mg', dosage: '1 tablet', timing: 'After lunch' }, { medicine: 'Vitamin C 500mg', dosage: '1 tablet', timing: 'With iron' }], notes: 'Hb 10.2 g/dL. Allergic to sulfa drugs (reported). Repeat CBC in 8 weeks.' },
    { d: 9, doc: 'gi', diagnosis: 'Gastritis', treatment: 'Avoid spicy food and NSAIDs; small frequent meals', prescription: [{ medicine: 'Pantoprazole 40mg', dosage: '1 tablet', timing: 'Before breakfast, 14 days' }], notes: 'Epigastric burning worse after meals. No alarm features.' },
  ];
  for (const v of visits) {
    const record = await prisma.medicalRecord.create({
      data: {
        patientId: patients.priya.id, doctorId: doctors[v.doc].id, hospitalId: hospital.id,
        visitDate: daysAgo(v.d), diagnosis: v.diagnosis, treatment: v.treatment, prescription: v.prescription, notes: v.notes,
        createdAt: daysAgo(v.d),
      },
    });
    await embedRecord(record.id);
  }

  await seedDemoQueue({ patients, doctors, hospital, dept });

  // ---- History for the analytics charts (last 14 days) ----
  const complaints = [
    ['Acid reflux after meals', 'Gastroenterology'], ['Persistent cough', 'Pulmonology'], ['Knee pain while walking', 'Orthopedics'],
    ['Headache and dizziness', 'Neurology'], ['Fever with chills', 'General Medicine'], ['Skin allergy', 'Dermatology'],
  ];
  let k = 0;
  for (let d = 13; d >= 1; d--) {
    const n = 1 + ((d * 7) % 4);
    for (let i = 0; i < n; i++, k++) {
      const [chief, specialty] = complaints[k % complaints.length];
      const p = Object.values(patients)[k % 4];
      const s = await prisma.intakeSession.create({
        data: {
          patientId: p.id, doctorId: doctors[specialty === 'Gastroenterology' ? 'gi' : 'gm'].id, hospitalId: hospital.id,
          status: 'VERIFIED', structuredAiData: summary(chief, specialty, `${chief}. Reviewed in clinic.`),
          createdAt: daysAgo(d, 3 + i), updatedAt: daysAgo(d, 2 + i),
        },
      });
      if (d % 5 === 0 && i === 0) {
        await prisma.emergencyAlert.create({ data: { sessionId: s.id, flaggedReason: 'Critical symptoms detected', resolved: true, resolvedAt: daysAgo(d, 2), createdAt: daysAgo(d, 3) } });
      }
    }
  }
  console.log('Demo data created.');
}

main()
  .then(() => {
    console.log(`
Admin    demo.admin@example.com   / ${PASSWORD}   (read-only)
Hospital demo.hospital@example.com / ${PASSWORD}   (CuraCare City Hospital)
Doctor   demo.doctor@example.com  / ${PASSWORD}   (General Medicine, has a queue + 1 emergency)
Doctor   demo.gastro@example.com  / ${PASSWORD}
Patient  demo.patient@example.com  (email code; dev codes appear in the API log)`);
  })
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => basePrisma.$disconnect());
