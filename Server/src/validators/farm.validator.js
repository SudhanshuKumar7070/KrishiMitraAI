import { z } from 'zod';
import mongoose from 'mongoose';

export const objectIdSchema = z
  .string()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), {
    message: 'Invalid ObjectId format',
  });

export const createFarmSchema = {
  body: z.object({
    name: z.string().trim().min(2, 'Farm name must be at least 2 characters').max(120),
    description: z.string().trim().max(1000).optional().default(''),
  }),
};

export const updateFarmSchema = {
  params: z.object({
    farmId: objectIdSchema,
  }),
  body: z
    .object({
      name: z.string().trim().min(2).max(120).optional(),
      description: z.string().trim().max(1000).optional(),
      status: z.enum(['draft', 'active', 'inactive']).optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided for update',
    }),
};

export const farmIdParamSchema = {
  params: z.object({
    farmId: objectIdSchema,
  }),
};

export const resolveLocationSchema = {
  body: z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracyMeters: z.number().min(0).optional(),
  }),
};
