import express from 'express';
import { aiQuota } from '../middleware/aiQuota.js';
import { validate } from '../middleware/validate.js';
import { authenticate } from '../middleware/authMiddleware.js';
import { authorizeRole } from '../middleware/roleMiddleware.js';
import { idParams } from '../schemas/common.js';
import { startSessionBody, submitAnswerBody } from '../schemas/sessionSchema.js';
import { chatBody } from '../schemas/doctorSchema.js';
import * as citizen from '../controllers/citizenController.js';

const router = express.Router();

// Citizen (patient) API. Queries run under the patient's RLS context.
router.use(authenticate, authorizeRole('PATIENT'));

router.get('/history', citizen.getHistory);
router.post('/chat', validate({ body: chatBody }), aiQuota, citizen.chat);

router.post('/sessions', validate({ body: startSessionBody }), citizen.startSession);
router.get('/sessions', citizen.listMySessions);
router.get('/sessions/:id', validate({ params: idParams }), citizen.getSession);
router.get('/sessions/:id/status', validate({ params: idParams }), citizen.getSessionStatus);
router.post('/sessions/:id/answer', validate({ params: idParams, body: submitAnswerBody }), aiQuota, citizen.submitAnswer);

export default router;
