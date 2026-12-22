import { aiClient } from '../services/aiClient.js';
import { assignmentService } from '../services/assignmentService.js';
import { raiseEmergency } from '../services/emergencyService.js';
import { emitToDoctor, emitToSession } from '../services/realtime.js';
import { answerAboutPatient } from '../services/ragService.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/httpError.js';

const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

// The opening question is fixed; every later question comes from the AI.
const OPENING_QUESTION = {
  en: 'Please describe your main health problem in your own words. When did it start?',
  hi: 'कृपया अपनी मुख्य स्वास्थ्य समस्या अपने शब्दों में बताइए। यह कब शुरू हुई?',
  bn: 'অনুগ্রহ করে আপনার প্রধান স্বাস্থ্য সমস্যাটি নিজের ভাষায় বলুন। এটি কবে শুরু হয়েছে?',
  ml: 'നിങ്ങളുടെ പ്രധാന ആരോഗ്യ പ്രശ്നം സ്വന്തം വാക്കുകളിൽ വിവരിക്കുക. ഇത് എപ്പോൾ തുടങ്ങി?',
  ta: 'உங்கள் முக்கிய உடல்நலப் பிரச்சினையை உங்கள் சொந்த வார்த்தைகளில் விவரிக்கவும். இது எப்போது தொடங்கியது?',
};

const sessionView = {
  id: true,
  status: true,
  sourceLanguage: true,
  structuredAiData: true,
  createdAt: true,
  updatedAt: true,
  hospital: { select: { id: true, name: true, city: true } },
  department: { select: { id: true, name: true } },
  doctor: { select: { doctorId: true, fullName: true, specialization: true } },
  questions: {
    orderBy: { questionNumber: 'asc' },
    select: { questionNumber: true, question: true, questionType: true, options: true, answer: true, answeredAt: true },
  },
  alerts: { select: { id: true, resolved: true, createdAt: true } },
};

function toQuestion(q) {
  return q && { questionNumber: q.questionNumber, question: q.question, questionType: q.questionType, options: q.options ?? [] };
}

function currentQuestion(session) {
  if (session.status !== 'PENDING') return null;
  const last = session.questions.at(-1);
  return last && !last.answer ? toQuestion(last) : null;
}

async function loadOwnSession(req, select = sessionView) {
  const session = await req.db.intakeSession.findFirst({
    where: { id: req.params.id, deletedAt: null },
    select: { ...select, patientId: true },
  });
  if (!session) throw notFound('Session not found');
  if (session.patientId !== req.user.patientProfileId) throw forbidden('Not authorized');
  const { patientId, ...rest } = session;
  return rest;
}

/** Doctors the patient may choose at a hospital (optionally one department). */
export const listDoctors = handle(async (req, res) => {
  const doctors = await assignmentService.listChoosableDoctors(req.query);
  return res.status(200).json({ success: true, data: { doctors } });
});

export const startSession = handle(async (req, res) => {
  const { hospitalId, departmentId, doctorId, language } = req.body;
  const patientId = req.user.patientProfileId;

  if (hospitalId) {
    const hospital = await req.db.hospital.findFirst({ where: { id: hospitalId, deletedAt: null } });
    if (!hospital) throw badRequest('Invalid hospital');
  }
  if (departmentId) {
    const department = await req.db.department.findFirst({ where: { id: departmentId, deletedAt: null } });
    if (!department) throw badRequest('Invalid department');
  }
  if (hospitalId && departmentId) {
    const link = await req.db.hospitalDepartment.findUnique({
      where: { hospitalId_departmentId: { hospitalId, departmentId } },
    });
    if (!link) throw badRequest('This department is not available at the selected hospital');
  }
  if (doctorId) {
    const choosable = await assignmentService.listChoosableDoctors({ hospitalId, departmentId });
    if (!choosable.some((d) => d.id === doctorId)) {
      throw badRequest(departmentId
        ? "That doctor isn't available in this department at the selected hospital"
        : "That doctor isn't available at the selected hospital");
    }
  }

  const session = await req.db.intakeSession.create({
    data: {
      patientId,
      hospitalId,
      departmentId,
      sourceLanguage: language,
      questions: {
        create: { questionNumber: 1, question: OPENING_QUESTION[language] ?? OPENING_QUESTION.en, questionType: 'free_text' },
      },
    },
    select: { id: true },
  });

  if (hospitalId) {
    await req.db.patientHospital.upsert({
      where: { patientId_hospitalId: { patientId, hospitalId } },
      create: { patientId, hospitalId },
      update: {},
    });
  }

  try {
    // The patient's choice if they made one (checked above), otherwise the least busy.
    const chosen = doctorId ? await assignmentService.assignChosenDoctor(session.id, doctorId) : null;
    if (!chosen) await assignmentService.assignDoctorToSession(session.id);
  } catch (error) {
    console.warn('[Session] Auto-assignment failed:', error.message);
  }

  const full = await req.db.intakeSession.findUnique({ where: { id: session.id }, select: sessionView });
  return res.status(201).json({
    success: true,
    message: 'Session created',
    data: { session: full, currentQuestion: currentQuestion(full) },
  });
});

export const getSession = handle(async (req, res) => {
  const session = await loadOwnSession(req);
  return res.status(200).json({ success: true, data: { session, currentQuestion: currentQuestion(session) } });
});

export const getSessionStatus = handle(async (req, res) => {
  const session = await loadOwnSession(req, { id: true, status: true, doctor: { select: { fullName: true } } });
  return res.status(200).json({ success: true, data: { session } });
});

// What browsers record: WebM/Opus (Chrome, Android), MP4/AAC (Safari, iPhone),
// Ogg/Opus (Firefox); plus common audio files.
const AUDIO_EXTENSIONS = {
  'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/aac': 'aac',
  'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
};

/**
 * A spoken answer as text. Nothing is stored: the text goes back to the
 * patient, who checks it and sends it as a normal answer, so it then gets the
 * same red-flag screen and intake processing as a typed one.
 */
const recordingType = (req) => String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();

/** Checks the upload is a non-empty recording before it can use the daily AI allowance. */
export function requireRecording(req, res, next) {
  if (!AUDIO_EXTENSIONS[recordingType(req)]) {
    return res.status(415).json({ success: false, message: 'Unsupported recording format' });
  }
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ success: false, message: 'The recording is empty' });
  }
  return next();
}

export const transcribeAnswer = handle(async (req, res) => {
  const type = recordingType(req);
  const extension = AUDIO_EXTENSIONS[type];
  const session = await loadOwnSession(req, { id: true, status: true, sourceLanguage: true });
  if (session.status !== 'PENDING') throw badRequest('This intake session is no longer active');

  const result = await aiClient.transcribeAudio(req.body, `answer.${extension}`, type, session.sourceLanguage, { requestId: req.id });
  return res.status(200).json({ success: true, data: { text: result?.raw_transcript ?? '' } });
});

export const submitAnswer = handle(async (req, res) => {
  const { answer, questionNumber } = req.body;
  const session = await loadOwnSession(req, {
    id: true,
    status: true,
    doctorId: true,
    sourceLanguage: true,
    structuredAiData: true,
    questions: { orderBy: { questionNumber: 'asc' } },
  });

  if (session.status !== 'PENDING') throw badRequest('This intake session is no longer active');

  const current = session.questions.at(-1);
  if (!current || current.questionNumber !== questionNumber || current.answer) {
    throw conflict(`Expected an answer for question ${current && !current.answer ? current.questionNumber : '(none)'}`);
  }

  // Record the answer only if nobody else did in the meantime.
  const answeredAt = new Date();
  const { count } = await req.db.sessionQuestion.updateMany({
    where: { id: current.id, answer: null },
    data: { answer, answeredAt },
  });
  if (!count) throw conflict('Question already answered');

  const history = session.questions.map((q) => ({
    question: q.question,
    answer: q.id === current.id ? answer : q.answer,
  }));
  const previous = session.structuredAiData && session.structuredAiData.chief_complaint
    ? session.structuredAiData
    : null;

  let ai;
  try {
    ai = await aiClient.processIntake(
      {
        session_id: session.id,
        raw_transcript: answer,
        source_language: session.sourceLanguage,
        response_language: session.sourceLanguage,
        conversation_history: history,
        question_count: history.length,
        previous_structured_data: previous,
      },
      { requestId: req.id },
    );
  } catch (err) {
    // Roll the answer back so the patient can simply retry.
    await req.db.sessionQuestion.update({ where: { id: current.id }, data: { answer: null, answeredAt: null } });
    throw err;
  }

  const transcript = history.map((h, i) => `Q${i + 1}: ${h.question}\nA${i + 1}: ${h.answer}`).join('\n\n');
  await req.db.intakeSession.update({
    where: { id: session.id },
    data: { rawTranscript: transcript, structuredAiData: ai.structured_data ?? {} },
  });

  if (ai.emergency?.is_emergency) {
    await raiseEmergency(session.id, ai.emergency.flagged_reason);
    return res.status(200).json({
      success: true,
      data: {
        emergency: true,
        isComplete: true,
        message: 'Your answers suggest you may need urgent care. Hospital staff have been alerted. Please go to the nearest help desk or emergency room now.',
      },
    });
  }

  const next = ai.next_question;
  if (ai.is_complete || !next?.question) {
    await req.db.intakeSession.update({ where: { id: session.id }, data: { status: 'COMPLETED' } });

    let doctorId = session.doctorId;
    if (!doctorId) {
      doctorId = await assignmentService.assignDoctorToSession(session.id).catch(() => null);
    }
    await Promise.all([
      emitToSession(session.id, 'session_complete', { sessionId: session.id }),
      emitToDoctor(doctorId, 'session_ready', { sessionId: session.id }),
    ]);

    return res.status(200).json({
      success: true,
      data: { emergency: false, isComplete: true, message: 'Thank you. Your intake is complete and a doctor will review it shortly.' },
    });
  }

  const created = await req.db.sessionQuestion.create({
    data: {
      sessionId: session.id,
      questionNumber: questionNumber + 1,
      question: next.question,
      questionType: next.question_type || (next.options?.length ? 'multiple_choice' : 'free_text'),
      options: next.options?.length ? next.options : undefined,
    },
  });

  const nextQuestion = toQuestion(created);
  await emitToSession(session.id, 'session_update', { nextQuestion });

  return res.status(200).json({ success: true, data: { emergency: false, isComplete: false, nextQuestion } });
});

// ---- Medical history & assistant ------------------------------------------

export const chat = handle(async (req, res) => {
  const { message, history } = req.body;
  const result = await answerAboutPatient(req.db, {
    patientId: req.user.patientProfileId,
    question: message,
    history,
    audience: 'patient',
    requestId: req.id,
  });
  return res.status(200).json({ success: true, data: result });
});
