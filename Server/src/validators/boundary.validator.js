import { z } from 'zod';
import { objectIdSchema } from './farm.validator.js';

export const createBoundarySchema = {
  params: z.object({
    farmId: objectIdSchema,
  }),
  body: z.object({
    geometry: z.object({
      type: z.literal('Polygon'),
      coordinates: z.array(z.array(z.array(z.number()))).min(1),
    }),
    captureMethod: z.enum(['manual']).optional().default('manual'),
  }),
};

export const boundaryIdParamSchema = {
  params: z.object({
    farmId: objectIdSchema,
    boundaryId: objectIdSchema,
  }),
};
