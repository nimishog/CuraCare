import { z } from 'zod';
import { uuid } from './common.js';

export const startSessionBody = z.object({
  hospitalId: uuid('hospital ID').optional(),
  departmentId: uuid('department ID').optional(),
  // A doctor the patient chose (optional; otherwise the least-busy one is assigned).
  doctorId: uuid('doctor ID').optional(),
  language: z.enum(['en', 'hi', 'bn', 'ml', 'ta']).default('en'),
}).refine((b) => !b.doctorId || b.hospitalId, { message: 'Choose the hospital first', path: ['doctorId'] });

export const doctorsQuery = z.object({
  hospitalId: uuid('hospital ID'),
  departmentId: uuid('department ID').optional(),
});

export const submitAnswerBody = z.object({
  answer: z.string().trim().min(1, 'Answer cannot be empty').max(4000),
  questionNumber: z.number().int().positive('Question number must be positive'),
});
