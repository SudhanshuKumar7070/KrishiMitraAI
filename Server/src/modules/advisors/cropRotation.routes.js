import express from 'express';
import { z } from 'zod';
import validate from '../../middlewares/validate.middleware.js';
import { farmIdParamSchema, objectIdSchema } from '../../validators/farm.validator.js';
import * as cropRotationController from './cropRotation.controller.js';

const router = express.Router({ mergeParams: true });

const createRotationSchema = {
  params: z.object({ farmId: objectIdSchema }),
  body: z
    .object({
      currentCrop: z.string().trim().min(2).max(100).optional(),
      season: z.string().trim().max(60).optional(),
      forceRefresh: z.boolean().optional().default(false),
    })
    .optional()
    .default({}),
};

router.post(
  '/crop-rotation/recommendations',
  validate(createRotationSchema),
  cropRotationController.requestCropRotationRecommendations
);
router.get(
  '/crop-rotation/recommendations/latest',
  validate(farmIdParamSchema),
  cropRotationController.getLatestRecommendation
);
router.get(
  '/crop-rotation/recommendations',
  validate(farmIdParamSchema),
  cropRotationController.getRecommendationHistory
);

export default router;
