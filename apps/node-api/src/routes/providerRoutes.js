import express from 'express';
import { validate } from '../middleware/validate.js';
import { authenticate } from '../middleware/authMiddleware.js';
import { authorizeRole } from '../middleware/roleMiddleware.js';
import { idParams } from '../schemas/common.js';
import {
  listSessionsQuery,
  alertParams,
  verifyBody,
  acknowledgeBody,
  availableDoctorsQuery,
  patientSearchQuery,
  recordBody,
  chatBody,
  walkInBody,
} from '../schemas/doctorSchema.js';
import { authLimiter } from '../middleware/rateLimit.js';
import { aiQuota } from '../middleware/aiQuota.js';
import * as provider from '../controllers/providerController.js';

const router = express.Router();

// Provider (doctor) API.
router.use(authenticate, authorizeRole('DOCTOR'));

router.get('/profile', provider.getDoctorProfile);
router.get('/available', validate({ query: availableDoctorsQuery }), provider.getAvailableDoctors);

// Intake review queue
router.get('/sessions', validate({ query: listSessionsQuery }), provider.listSessions);
router.get('/sessions/:id', validate({ params: idParams }), provider.getSessionDetail);
router.post('/sessions/:id/claim', validate({ params: idParams }), provider.claimSession);
router.post('/sessions/:id/verify', validate({ params: idParams, body: verifyBody }), provider.verifySession);

// Patients: search, history, structured visits, AI summary of history
router.get('/patients', validate({ query: patientSearchQuery }), provider.searchPatients);
// Before /patients/:id. Rate-limited: it checks a date of birth.
router.post('/patients/walk-in', authLimiter, validate({ body: walkInBody }), provider.verifyWalkIn);
router.get('/patients/:id', validate({ params: idParams }), provider.getPatient);
router.post('/patients/:id/records', validate({ params: idParams, body: recordBody }), provider.createRecord);
router.post('/patients/:id/ask', validate({ params: idParams, body: chatBody }), aiQuota, provider.askAboutPatient);

// Open emergencies at the doctor's hospitals, whoever they're assigned to.
router.get('/emergencies', provider.listHospitalEmergencies);
router.post('/alerts/:alertId/acknowledge', validate({ params: alertParams, body: acknowledgeBody }), provider.acknowledgeEmergency);

export default router;
