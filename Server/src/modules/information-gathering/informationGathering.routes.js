import express from 'express';
import { z } from 'zod';
import validate from '../../middlewares/validate.middleware.js';
import { farmIdParamSchema, objectIdSchema } from '../../validators/farm.validator.js';
import * as informationGatheringController from './informationGathering.controller.js';

const router = express.Router({ mergeParams: true });

const startSchema = {
  params: z.object({ farmId: objectIdSchema }),
  body: z
    .object({
      boundaryId: objectIdSchema.optional(),
      requestId: z.string().trim().min(1).max(120).optional(),
      idempotencyKey: z.string().trim().min(1).max(120).optional(),
      forceRefresh: z.boolean().optional().default(false),
      executeSync: z.boolean().optional().default(false),
    })
    .optional()
    .default({}),
};

const runIdParamSchema = {
  params: z.object({
    farmId: objectIdSchema,
    runId: objectIdSchema,
  }),
};

router.post(
  '/information-gathering',
  validate(startSchema),
  informationGatheringController.startInformationGathering
);
router.get(
  '/information-gathering/latest',
  validate(farmIdParamSchema),
  informationGatheringController.getLatestInformationGatheringRun
);
router.get(
  '/information-gathering/:runId',
  validate(runIdParamSchema),
  informationGatheringController.getInformationGatheringRunById
);

export default router;
