import express from 'express';
import { validate } from '../middleware/validate.js';
import { authenticate } from '../middleware/authMiddleware.js';
import { authLimiter, otpSendLimiter } from '../middleware/rateLimit.js';
import {
  emailBody,
  loginBody,
  doctorRegisterBody,
  patientVerifyBody,
  patientRegisterBody,
  resendBody,
  forgotPasswordBody,
  resetPasswordBody,
  adminAccessRequestBody,
} from '../schemas/authSchema.js';
import auth from '../controllers/authController.js';

const router = express.Router();

// Email + password sign-in (doctors, hospital admins, admins). Returns a session token.
router.post('/login', authLimiter, validate({ body: loginBody }), auth.login);

// Doctor registration
router.post('/doctor/send-registration-otp', otpSendLimiter, validate({ body: emailBody }), auth.sendDoctorRegistrationOTP);
router.post('/doctor/register', authLimiter, validate({ body: doctorRegisterBody }), auth.registerDoctor);

// Patient passwordless login / registration
router.post('/patient/send-otp', otpSendLimiter, validate({ body: emailBody }), auth.sendPatientOTP);
router.post('/patient/verify-otp', authLimiter, validate({ body: patientVerifyBody }), auth.verifyPatientOTP);
router.post('/patient/register', authLimiter, validate({ body: patientRegisterBody }), auth.registerPatient);

// Password reset for doctors, hospital admins and admins (emailed code)
// Asking to become a platform admin: a code to verify the email, then the request.
router.post('/admin-access/send-otp', otpSendLimiter, validate({ body: emailBody }), auth.sendAdminAccessCode);
router.post('/admin-access/request', authLimiter, validate({ body: adminAccessRequestBody }), auth.requestAdminAccess);

router.post('/password/forgot', otpSendLimiter, validate({ body: forgotPasswordBody }), auth.forgotPassword);
router.post('/password/reset', authLimiter, validate({ body: resetPasswordBody }), auth.resetPassword);

router.post('/resend-otp', otpSendLimiter, validate({ body: resendBody }), auth.resendOTP);

router.get('/me', authenticate, auth.getMe);
router.post('/logout', authenticate, auth.logout);

export default router;
