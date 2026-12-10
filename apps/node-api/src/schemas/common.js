import { z } from 'zod';

export const uuid = (label = 'ID') => z.string().uuid(`Invalid ${label}`);
export const idParams = z.object({ id: uuid() });

export const email = z
  .string({ required_error: 'email is required' })
  .trim()
  .toLowerCase()
  .email('invalid email');

export const pagination = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};
