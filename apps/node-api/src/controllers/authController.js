import * as authService from '../services/authService.js';

// Wraps async handlers so rejected promises reach the error handler.
const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

const otpSent = (res) =>
  res.status(200).json({ success: true, message: 'Verification code sent' });

export default {
  login: handle(async (req, res) => {
    const data = await authService.login(req.body.email, req.body.password);
    return res.status(200).json({ success: true, data });
  }),

  sendDoctorRegistrationOTP: handle(async (req, res) => {
    await authService.sendDoctorRegistrationOTP(req.body.email, req.ip);
    return otpSent(res);
  }),

  registerDoctor: handle(async (req, res) => {
    const data = await authService.registerDoctor(req.body);
    return res.status(201).json({ success: true, message: 'Doctor registered successfully', data });
  }),

  sendPatientOTP: handle(async (req, res) => {
    await authService.sendPatientOTP(req.body.email, req.ip);
    return otpSent(res);
  }),

  verifyPatientOTP: handle(async (req, res) => {
    const data = await authService.verifyPatientOTP(req.body.email, req.body.otpCode);
    return res.status(200).json({ success: true, data });
  }),

  registerPatient: handle(async (req, res) => {
    const data = await authService.registerPatient(req.body);
    return res.status(201).json({ success: true, message: 'Patient registered successfully', data });
  }),

  resendOTP: handle(async (req, res) => {
    await authService.resendOTP(req.body.email, req.body.purpose, req.ip);
    return otpSent(res);
  }),

  forgotPassword: handle(async (req, res) => {
    await authService.requestPasswordReset(req.body.email, req.ip);
    return res.status(200).json({ success: true, message: 'If an account exists for this email, a reset code has been sent.' });
  }),

  resetPassword: handle(async (req, res) => {
    await authService.resetPassword(req.body);
    return res.status(200).json({ success: true, message: 'Password updated. Please sign in with your new password.' });
  }),

  getMe: handle(async (req, res) => {
    const user = await authService.getCurrentUser(req.user);
    return res.status(200).json({ success: true, data: { user } });
  }),

  logout: handle(async (req, res) => {
    await authService.logout(req.sessionId);
    return res.status(200).json({ success: true, message: 'Logged out successfully' });
  }),
};
