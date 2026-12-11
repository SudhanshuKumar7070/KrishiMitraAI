import express from 'express';
import { z } from 'zod';
import validate from '../../middlewares/validate.middleware.js';
import { farmIdParamSchema, objectIdSchema } from '../../validators/farm.validator.js';
import * as soilHealthController from './soilHealth.controller.js';

const router = express.Router({ mergeParams: true });

const createAssessmentSchema = {
  params: z.object({ farmId: objectIdSchema }),
  body: z.object({ forceRefresh: z.boolean().optional().default(false) }).optional().default({}),
};

router.post(
  '/soil-health/assessments',
  validate(createAssessmentSchema),
  soilHealthController.requestSoilHealthAssessment
);
router.get(
  '/soil-health/assessments/latest',
  validate(farmIdParamSchema),
  soilHealthController.getLatestAssessment
);
router.get(
  '/soil-health/assessments',
  validate(farmIdParamSchema),
  soilHealthController.getAssessmentHistory
);

export default router;
