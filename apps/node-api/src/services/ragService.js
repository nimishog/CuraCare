import { systemPrisma } from '../config/prisma.js';
import { aiClient } from './aiClient.js';

const TOP_K = 6;
const toVector = (values) => `[${values.map((v) => Number(v).toFixed(7)).join(',')}]`;

/** Plain-text rendering of a medical record, used for embedding and as RAG context. */
export function recordText(r) {
  const meds = Array.isArray(r.prescription)
    ? r.prescription.map((p) => [p.medicine, p.dosage, p.timing].filter(Boolean).join(' ')).join('; ')
    : '';
  return [
    `Visit on ${new Date(r.visitDate).toISOString().slice(0, 10)}`,
    r.hospital?.name && `at ${r.hospital.name}`,
    r.doctor?.fullName && `with Dr. ${r.doctor.fullName} (${r.doctor.specialization})`,
    `Diagnosis: ${r.diagnosis}`,
    r.treatment && `Treatment: ${r.treatment}`,
    meds && `Prescription: ${meds}`,
    r.notes && `Notes: ${r.notes}`,
  ]
    .filter(Boolean)
    .join('. ');
}

const recordInclude = {
  doctor: { select: { fullName: true, specialization: true } },
  hospital: { select: { name: true } },
};

/**
 * Computes and stores the embedding for a record. Best effort: a failure
 * leaves the record un-embedded (backfill with `npm run embed-records`).
 */
export async function embedRecord(recordId) {
  try {
    const record = await systemPrisma.medicalRecord.findUnique({ where: { id: recordId }, include: recordInclude });
    if (!record) return false;
    const [vector] = await aiClient.embed([recordText(record)], 'RETRIEVAL_DOCUMENT');
    await systemPrisma.tx((tx) => tx.$executeRaw`
      UPDATE "MedicalRecord" SET "embedding" = ${toVector(vector)}::vector, "embeddedAt" = NOW()
      WHERE "id" = ${recordId}`);
    return true;
  } catch (err) {
    console.error(`[RAG] Embedding record ${recordId} failed:`, err.message);
    return false;
  }
}

/**
 * Retrieval-augmented answer about one patient's history.
 * `db` is the caller's RLS-scoped client: a patient can only ever retrieve
 * their own rows, even though the query also filters by patientId.
 */
export async function answerAboutPatient(db, { patientId, question, history = [], audience, requestId }) {
  const [queryVector] = await aiClient.embed([question], 'RETRIEVAL_QUERY', { requestId });

  const nearest = await db.tx((tx) => tx.$queryRaw`
    SELECT "id", 1 - ("embedding" <=> ${toVector(queryVector)}::vector) AS score
    FROM "MedicalRecord"
    WHERE "patientId" = ${patientId} AND "deletedAt" IS NULL AND "embedding" IS NOT NULL
    ORDER BY "embedding" <=> ${toVector(queryVector)}::vector
    LIMIT ${TOP_K}`);

  const ids = nearest.map((n) => n.id);
  const [records, recentSessions] = await Promise.all([
    db.medicalRecord.findMany({
      where: ids.length ? { id: { in: ids } } : { patientId, deletedAt: null },
      include: recordInclude,
      orderBy: { visitDate: 'desc' },
      take: TOP_K,
    }),
    db.intakeSession.findMany({
      where: { patientId, deletedAt: null, status: { in: ['COMPLETED', 'ESCALATED', 'VERIFIED'] } },
      orderBy: { createdAt: 'desc' },
      take: 3,
      select: { id: true, createdAt: true, structuredAiData: true },
    }),
  ]);

  // Keep similarity order: the most relevant record goes first to the model.
  if (ids.length) records.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));

  const contexts = [
    ...records.map((r) => ({ id: `record:${r.id}`, date: r.visitDate.toISOString().slice(0, 10), text: recordText(r) })),
    ...recentSessions
      .filter((s) => s.structuredAiData?.clinical_summary)
      .map((s) => ({
        id: `intake:${s.id}`,
        date: s.createdAt.toISOString().slice(0, 10),
        text: `Intake questionnaire. Chief complaint: ${s.structuredAiData.chief_complaint}. Summary: ${s.structuredAiData.clinical_summary}`,
      })),
  ];

  const result = await aiClient.ragAnswer(
    { question, contexts, history: history.slice(-6), audience },
    { requestId },
  );
  return { answer: result.answer, sources: contexts.filter((c) => result.citations?.includes(c.id)) };
}
