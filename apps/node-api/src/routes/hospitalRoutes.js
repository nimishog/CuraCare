import express from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { firebaseAuthMiddleware } from '../middleware/authMiddleware.js';
import { authorizeRole } from '../middleware/roleMiddleware.js';
import { uuid } from '../schemas/common.js';
import * as hospital from '../controllers/hospitalController.js';

const router = express.Router();
const doctorParams = z.object({ doctorId: uuid('doctor ID') });
const departmentParams = z.object({ departmentId: uuid('department ID') });
const alertParams = z.object({ alertId: uuid('alert ID') });
const assignBody = z.object({ doctorId: uuid('doctor ID') });
const resolveBody = z.object({ actionTaken: z.string().trim().min(1, 'Describe the action taken').max(2000) });

// Hospital panel: scoped to the signed-in hospital admin's hospital.
router.use(firebaseAuthMiddleware, authorizeRole('HOSPITAL_ADMIN'));

router.get('/overview', hospital.overview);
router.get('/emergencies', hospital.emergencies);
router.post('/emergencies/:alertId/assign', validate({ params: alertParams, body: assignBody }), hospital.assignEmergency);
router.post('/emergencies/:alertId/resolve', validate({ params: alertParams, body: resolveBody }), hospital.resolveEmergency);
router.get('/doctors', hospital.doctors);
router.post('/doctors/:doctorId/approve', validate({ params: doctorParams }), hospital.approveDoctor);
router.delete('/doctors/:doctorId', validate({ params: doctorParams }), hospital.removeDoctor);
router.get('/departments', hospital.departments);
router.post('/departments/:departmentId', validate({ params: departmentParams }), hospital.addDepartment);
router.delete('/departments/:departmentId', validate({ params: departmentParams }), hospital.removeDepartment);

export default router;
