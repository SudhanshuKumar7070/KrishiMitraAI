import express from 'express';
import { z } from 'zod';
import validate from '../../middlewares/validate.middleware.js';
import { farmIdParamSchema, objectIdSchema } from '../../validators/farm.validator.js';
import * as intelligenceController from './intelligence.controller.js';

const router = express.Router({ mergeParams: true });

const jobParamSchema = {
  params: z.object({
    farmId: objectIdSchema,
    jobId: z.string().trim().min(1).max(200),
  }),
};

router.post('/intelligence', validate(farmIdParamSchema), intelligenceController.triggerIntelligenceGeneration);
router.get(
  '/intelligence/jobs/:jobId',
  validate(jobParamSchema),
  intelligenceController.getIntelligenceJobStatus
);
router.get('/intelligence/current', validate(farmIdParamSchema), intelligenceController.getCurrentIntelligence);
router.get('/intelligence/history', validate(farmIdParamSchema), intelligenceController.getIntelligenceHistory);

export default router;
