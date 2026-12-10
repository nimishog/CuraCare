import rateLimit from 'express-rate-limit';

const handler = (req, res) =>
  res.status(429).json({ success: false, message: 'Too many requests, please try again later' });

// Endpoints that send an email (OTP). Tight limit per IP.
export const otpSendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler,
});

// Endpoints that check an OTP or create an account.
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler,
});

// General API limit.
export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler,
});
