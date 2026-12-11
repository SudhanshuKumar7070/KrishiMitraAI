import express from 'express';
import { z } from 'zod';
import validate from '../../middlewares/validate.middleware.js';
import { farmIdParamSchema, objectIdSchema } from '../../validators/farm.validator.js';
import * as soilRestorationController from './soilRestoration.controller.js';

const router = express.Router({ mergeParams: true });

const createRestorationSchema = {
  params: z.object({ farmId: objectIdSchema }),
  body: z
    .object({
      focusArea: z.string().trim().max(120).optional(),
      forceRefresh: z.boolean().optional().default(false),
    })
    .optional()
    .default({}),
};

router.post(
  '/soil-restoration/recommendations',
  validate(createRestorationSchema),
  soilRestorationController.requestSoilRestorationRecommendations
);
router.get(
  '/soil-restoration/recommendations/latest',
  validate(farmIdParamSchema),
  soilRestorationController.getLatestRecommendation
);
router.get(
  '/soil-restoration/recommendations',
  validate(farmIdParamSchema),
  soilRestorationController.getRecommendationHistory
);

export default router;
