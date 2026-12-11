import express from 'express';
import { z } from 'zod';
import validate from '../../middlewares/validate.middleware.js';
import { farmIdParamSchema, objectIdSchema } from '../../validators/farm.validator.js';
import * as companionController from './companionPlanting.controller.js';

const router = express.Router({ mergeParams: true });

const createRecommendationSchema = {
  params: z.object({ farmId: objectIdSchema }),
  body: z
    .object({
      cropCycleId: objectIdSchema.optional(),
      cropName: z.string().trim().min(2).max(100).optional(),
      season: z.string().trim().max(60).optional(),
      forceRefresh: z.boolean().optional().default(false),
    })
    .optional()
    .default({}),
};

router.post(
  '/companion-planting/recommendations',
  validate(createRecommendationSchema),
  companionController.requestCompanionRecommendations
);
router.get(
  '/companion-planting/recommendations/latest',
  validate(farmIdParamSchema),
  companionController.getLatestRecommendation
);
router.get(
  '/companion-planting/recommendations',
  validate(farmIdParamSchema),
  companionController.getRecommendationHistory
);

export default router;
