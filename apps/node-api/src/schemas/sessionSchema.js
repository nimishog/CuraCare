import { z } from 'zod';
import { uuid } from './common.js';

export const startSessionBody = z.object({
  hospitalId: uuid('hospital ID').optional(),
  departmentId: uuid('department ID').optional(),
  language: z.enum(['en', 'hi', 'bn', 'ml', 'ta']).default('en'),
});

export const submitAnswerBody = z.object({
  answer: z.string().trim().min(1, 'Answer cannot be empty').max(4000),
  questionNumber: z.number().int().positive('Question number must be positive'),
});
