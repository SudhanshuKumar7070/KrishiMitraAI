import express from 'express';
import { z } from 'zod';
import validate from '../../middlewares/validate.middleware.js';
import { farmIdParamSchema, objectIdSchema } from '../../validators/farm.validator.js';
import * as cropCycleController from './cropCycle.controller.js';

const router = express.Router({ mergeParams: true });

const createCropCycleSchema = {
  params: z.object({ farmId: objectIdSchema }),
  body: z.object({
    boundaryId: objectIdSchema.optional(),
    cropName: z.string().trim().min(2).max(100),
    cropFamily: z.string().trim().max(100).optional(),
    plantingDate: z.string().min(4),
    expectedHarvestDate: z.string().nullable().optional(),
    season: z.string().trim().max(60).optional(),
    status: z.enum(['planned', 'active']).optional(),
  }),
};

const updateCropCycleSchema = {
  params: z.object({ farmId: objectIdSchema, cycleId: objectIdSchema }),
  body: z
    .object({
      cropName: z.string().trim().min(2).max(100).optional(),
      cropFamily: z.string().trim().max(100).optional(),
      plantingDate: z.string().min(4).optional(),
      expectedHarvestDate: z.string().nullable().optional(),
      season: z.string().trim().max(60).optional(),
      status: z.enum(['planned', 'active', 'harvested', 'cancelled']).optional(),
    })
    .refine((d) => Object.keys(d).length > 0, { message: 'At least one field required' }),
};

router.post('/crop-cycles', validate(createCropCycleSchema), cropCycleController.createCropCycle);
router.get('/crop-cycles', validate(farmIdParamSchema), cropCycleController.listCropCycles);
router.patch(
  '/crop-cycles/:cycleId',
  validate(updateCropCycleSchema),
  cropCycleController.updateCropCycle
);

export default router;
