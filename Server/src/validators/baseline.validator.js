import { z } from 'zod';
import { objectIdSchema } from './farm.validator.js';

export const createBaselineJobSchema = {
  params: z.object({
    farmId: objectIdSchema,
  }),
  body: z
    .object({
      boundaryId: objectIdSchema.optional(),
    })
    .optional()
    .default({}),
};

export const baselineJobParamSchema = {
  params: z.object({
    farmId: objectIdSchema,
    jobId: objectIdSchema,
  }),
};
