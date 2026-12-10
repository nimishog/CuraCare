import express from 'express';
import { validate } from '../middleware/validate.js';
import { firebaseAuthMiddleware } from '../middleware/authMiddleware.js';
import { authLimiter, otpSendLimiter } from '../middleware/rateLimit.js';
import {
  emailBody,
  doctorRegisterBody,
  patientVerifyBody,
  patientRegisterBody,
  resendBody,
  forgotPasswordBody,
  resetPasswordBody,
} from '../schemas/authSchema.js';
import auth from '../controllers/authController.js';

const router = express.Router();

// Doctor registration (login is done client-side with Firebase email/password)
router.post('/doctor/send-registration-otp', otpSendLimiter, validate({ body: emailBody }), auth.sendDoctorRegistrationOTP);
router.post('/doctor/register', authLimiter, validate({ body: doctorRegisterBody }), auth.registerDoctor);

// Patient passwordless login / registration
router.post('/patient/send-otp', otpSendLimiter, validate({ body: emailBody }), auth.sendPatientOTP);
router.post('/patient/verify-otp', authLimiter, validate({ body: patientVerifyBody }), auth.verifyPatientOTP);
router.post('/patient/register', authLimiter, validate({ body: patientRegisterBody }), auth.registerPatient);

// Password reset for doctors, hospital admins and admins (emailed code)
router.post('/password/forgot', otpSendLimiter, validate({ body: forgotPasswordBody }), auth.forgotPassword);
router.post('/password/reset', authLimiter, validate({ body: resetPasswordBody }), auth.resetPassword);

router.post('/resend-otp', otpSendLimiter, validate({ body: resendBody }), auth.resendOTP);

router.get('/me', firebaseAuthMiddleware, auth.getMe);
router.post('/logout', firebaseAuthMiddleware, auth.logout);

export default router;
