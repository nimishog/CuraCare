import express from 'express';
import { aiQuota } from '../middleware/aiQuota.js';
import { validate } from '../middleware/validate.js';
import { authenticate, patientPage } from '../middleware/authMiddleware.js';
import { authorizeRole } from '../middleware/roleMiddleware.js';
import { idParams } from '../schemas/common.js';
import { doctorsQuery, startSessionBody, submitAnswerBody } from '../schemas/sessionSchema.js';
import { chatBody } from '../schemas/doctorSchema.js';
import * as citizen from '../controllers/citizenController.js';

const router = express.Router();

// Citizen (patient) API. Queries run under the patient's RLS context.

// The busiest pages: sign-in check and read in one database statement
// (app_patient_page), with the same answers as the middleware below.
router.get('/history', patientPage('history'));
router.get('/sessions', patientPage('sessions'));

router.use(authenticate, authorizeRole('PATIENT'));

router.post('/chat', validate({ body: chatBody }), aiQuota, citizen.chat);

router.get('/doctors', validate({ query: doctorsQuery }), citizen.listDoctors);
router.post('/sessions', validate({ body: startSessionBody }), citizen.startSession);
router.get('/sessions/:id', validate({ params: idParams }), citizen.getSession);
router.get('/sessions/:id/status', validate({ params: idParams }), citizen.getSessionStatus);
router.post('/sessions/:id/answer', validate({ params: idParams, body: submitAnswerBody }), aiQuota, citizen.submitAnswer);

// A spoken answer to text. Answers are capped at 90 s in the browser (WebM/Opus
// is ~0.3 MB a minute); 3 MB stays well inside a Lambda Function URL's 6 MB.
router.post(
  '/sessions/:id/transcribe',
  validate({ params: idParams }),
  express.raw({ type: 'audio/*', limit: '3mb' }),
  citizen.requireRecording,
  aiQuota,
  citizen.transcribeAnswer,
);

export default router;
