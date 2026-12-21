import { z } from 'zod';
import { email, uuid } from './common.js';

const password = z
  .string({ error: 'password is required' })
  .min(8, 'password must be at least 8 characters')
  .max(200, 'password must be at most 200 characters')
  .regex(/[A-Z]/, 'password must contain at least one uppercase letter')
  .regex(/[0-9]/, 'password must contain at least one number');

const otpCode = z
  .string({ error: 'otpCode is required' })
  .regex(/^\d{6}$/, 'OTP must be 6 digits');

const name = z.string({ error: 'fullName is required' }).trim().min(1).max(120);

export const emailBody = z.object({ email });

// No strength rules here: accounts created before a rule change must still sign in.
export const loginBody = z.object({
  email,
  password: z.string({ error: 'password is required' }).min(1).max(200),
});

export const doctorRegisterBody = z.object({
  email,
  otpCode,
  fullName: name,
  password,
  specialization: z.string({ error: 'specialization is required' }).trim().min(1).max(120),
  departmentIds: z.array(uuid('department ID')).max(20).default([]),
  hospitalIds: z.array(uuid('hospital ID')).max(20).default([]),
});

export const patientVerifyBody = z.object({ email, otpCode });

export const patientRegisterBody = z.object({
  registrationToken: z.string().min(32).max(128),
  fullName: name,
  dateOfBirth: z
    .string({ error: 'dateOfBirth is required' })
    .date('dateOfBirth must be a valid date (YYYY-MM-DD)')
    .refine((d) => new Date(d) <= new Date(), 'dateOfBirth cannot be in the future'),
  bloodType: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).optional(),
});

export const forgotPasswordBody = z.object({ email });

export const resetPasswordBody = z.object({ email, otpCode, newPassword: password });

export const resendBody = z.object({
  email,
  purpose: z.enum(['REGISTER_DOCTOR', 'PATIENT_AUTH']),
});

// Asking to become a platform admin (verified with an emailed code).
export const adminAccessRequestBody = z.object({
  email,
  otpCode,
  fullName: name,
  reason: z.string({ error: 'reason is required' }).trim().min(10, 'Tell the admins a little more (at least 10 characters)').max(1000),
  // A platform admin (default), or the admin of one hospital.
  role: z.enum(['ADMIN', 'HOSPITAL_ADMIN']).default('ADMIN'),
  hospitalId: uuid('hospital ID').optional(),
}).refine((b) => b.role !== 'HOSPITAL_ADMIN' || b.hospitalId, { message: 'Choose your hospital', path: ['hospitalId'] });
