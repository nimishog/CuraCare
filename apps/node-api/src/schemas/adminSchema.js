import { z } from 'zod';
import { pagination, uuid } from './common.js';

export const hospitalBody = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200),
  address: z.string().trim().min(1, 'Address is required').max(500),
  city: z.string().trim().min(1, 'City is required').max(100),
});

export const hospitalUpdateBody = hospitalBody.partial().refine((b) => Object.keys(b).length > 0, 'No fields to update');

export const departmentBody = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  description: z.string().trim().max(500).optional(),
});

export const listQuery = z.object({ ...pagination, search: z.string().trim().max(100).optional() });

export const hospitalDepartmentParams = z.object({ hospitalId: uuid('hospital ID'), departmentId: uuid('department ID') });
export const hospitalDoctorParams = z.object({ hospitalId: uuid('hospital ID'), doctorId: uuid('doctor ID') });
export const doctorParams = z.object({ doctorId: uuid('doctor ID') });
export const doctorStatusBody = z.object({ isActive: z.boolean() });

export const hospitalAdminBody = z.object({
  email: z.string().trim().toLowerCase().email('invalid email'),
  fullName: z.string().trim().min(1, 'Name is required').max(120),
});

export const listDoctorsQuery = z.object({
  ...pagination,
  status: z.enum(['pending', 'active', 'all']).default('all'),
});

export const accessRequestsQuery = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'all']).default('pending'),
});

export const rejectRequestBody = z.object({
  note: z.string().trim().max(500).optional(),
});

export const adminStatusBody = z.object({ isActive: z.boolean() });
