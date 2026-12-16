import { z } from 'zod';
import { pagination, uuid } from './common.js';

export const listSessionsQuery = z.object({
  scope: z.enum(['mine', 'unassigned']).default('mine'),
  status: z.enum(['PENDING', 'COMPLETED', 'ESCALATED', 'VERIFIED']).optional(),
  ...pagination,
});

export const alertParams = z.object({ alertId: uuid('alert ID') });

const prescriptionItems = z
  .array(
    z.object({
      medicine: z.string().trim().min(1).max(200),
      dosage: z.string().trim().max(200).default(''),
      timing: z.string().trim().max(200).default(''),
    }),
  )
  .max(50)
  .default([]);

export const verifyBody = z.object({
  diagnosis: z.string().trim().max(2000).optional(),
  treatment: z.string().trim().max(5000).optional(),
  notes: z.string().trim().max(5000).optional(),
  prescription: z
    .array(
      z.object({
        medicine: z.string().trim().min(1).max(200),
        dosage: z.string().trim().max(200).default(''),
        timing: z.string().trim().max(200).default(''),
      }),
    )
    .max(50)
    .default([]),
});

export const acknowledgeBody = z.object({
  actionTaken: z.string().trim().min(1, 'Action taken is required').max(2000),
});

export const availableDoctorsQuery = z.object({
  hospitalId: uuid('hospital ID').optional(),
  departmentId: uuid('department ID').optional(),
});

export const patientSearchQuery = z.object({ q: z.string().trim().max(120).optional() });

export const walkInBody = z.object({
  patientId: z.string().trim().toUpperCase().regex(/^P_\d{6,}$/, 'Patient ID looks like P_100001'),
  dateOfBirth: z.string({ required_error: 'dateOfBirth is required' }).date('dateOfBirth must be YYYY-MM-DD'),
});

export const recordBody = z.object({
  hospitalId: uuid('hospital ID').optional(),
  diagnosis: z.string().trim().min(1, 'Diagnosis is required').max(2000),
  treatment: z.string().trim().max(5000).optional(),
  notes: z.string().trim().max(5000).optional(),
  prescription: prescriptionItems,
  visitDate: z.string().datetime({ offset: true }).optional()
    .refine((d) => !d || new Date(d) <= new Date(Date.now() + 60_000), 'visitDate cannot be in the future'),
});

export const chatBody = z.object({
  message: z.string().trim().min(1).max(1000),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) })).max(20).default([]),
});
