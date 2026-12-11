import express from 'express';
import validate from '../../middlewares/validate.middleware.js';
import { farmIdParamSchema } from '../../validators/farm.validator.js';
import {
  createBaselineJobSchema,
  baselineJobParamSchema,
} from '../../validators/baseline.validator.js';
import * as baselineController from './baseline.controller.js';

const router = express.Router({ mergeParams: true });

router.post(
  '/baseline-jobs',
  validate(createBaselineJobSchema),
  baselineController.createBaselineJob
);
router.get('/baselines', validate(farmIdParamSchema), baselineController.listBaselines);
router.get(
  '/baseline-jobs/:jobId',
  validate(baselineJobParamSchema),
  baselineController.getBaselineJob
);

export default router;
