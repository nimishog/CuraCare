import express from 'express';
import { validate } from '../middleware/validate.js';
import { authenticate } from '../middleware/authMiddleware.js';
import { authorizeRole } from '../middleware/roleMiddleware.js';
import { rejectReadOnlyWrites } from '../middleware/readOnlyMiddleware.js';
import { idParams } from '../schemas/common.js';
import {
  hospitalBody,
  hospitalUpdateBody,
  departmentBody,
  listQuery,
  hospitalDepartmentParams,
  hospitalDoctorParams,
  doctorParams,
  doctorStatusBody,
  listDoctorsQuery,
  hospitalAdminBody,
  accessRequestsQuery,
  rejectRequestBody,
  adminStatusBody,
} from '../schemas/adminSchema.js';
import * as admin from '../controllers/adminController.js';

const router = express.Router();

// Admin accounts are created with `npm run create-admin`. Read-only admins (the
// public demo account) can view everything here but change nothing.
router.use(authenticate, authorizeRole('ADMIN'), rejectReadOnlyWrites);

router.get('/analytics/overview', admin.analyticsOverview);
router.get('/analytics/facilities', admin.facilityMetrics);
router.get('/system/health', admin.systemHealth);

router.post('/hospitals', validate({ body: hospitalBody }), admin.createHospital);
router.get('/hospitals', validate({ query: listQuery }), admin.listHospitals);
router.get('/hospitals/:id', validate({ params: idParams }), admin.getHospital);
router.patch('/hospitals/:id', validate({ params: idParams, body: hospitalUpdateBody }), admin.updateHospital);
router.delete('/hospitals/:id', validate({ params: idParams }), admin.deleteHospital);

router.post('/departments', validate({ body: departmentBody }), admin.createDepartment);
router.get('/departments', validate({ query: listQuery }), admin.listDepartments);

router.post('/hospitals/:hospitalId/departments/:departmentId', validate({ params: hospitalDepartmentParams }), admin.linkHospitalDepartment);
router.delete('/hospitals/:hospitalId/departments/:departmentId', validate({ params: hospitalDepartmentParams }), admin.unlinkHospitalDepartment);

router.post('/hospitals/:hospitalId/doctors/:doctorId', validate({ params: hospitalDoctorParams }), admin.linkHospitalDoctor);
router.delete('/hospitals/:hospitalId/doctors/:doctorId', validate({ params: hospitalDoctorParams }), admin.unlinkHospitalDoctor);

router.get('/hospital-admins', admin.listHospitalAdmins);
router.post('/hospitals/:id/admins', validate({ params: idParams, body: hospitalAdminBody }), admin.createHospitalAdmin);

router.get('/doctors', validate({ query: listDoctorsQuery }), admin.listDoctors);
router.patch('/doctors/:doctorId/status', validate({ params: doctorParams, body: doctorStatusBody }), admin.setDoctorStatus);

// Platform admins: requests to join, and revoking/restoring access.
router.get('/access-requests', validate({ query: accessRequestsQuery }), admin.listAccessRequests);
router.post('/access-requests/:id/approve', validate({ params: idParams }), admin.approveAccessRequest);
router.post('/access-requests/:id/reject', validate({ params: idParams, body: rejectRequestBody }), admin.rejectAccessRequest);
router.get('/admins', admin.listAdmins);
router.patch('/admins/:id/status', validate({ params: idParams, body: adminStatusBody }), admin.setAdminStatus);

export default router;
