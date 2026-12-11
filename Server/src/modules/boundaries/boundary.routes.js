import express from 'express';
import validate from '../../middlewares/validate.middleware.js';
import { farmIdParamSchema } from '../../validators/farm.validator.js';
import {
  createBoundarySchema,
  boundaryIdParamSchema,
} from '../../validators/boundary.validator.js';
import * as boundaryController from './boundary.controller.js';

const router = express.Router({ mergeParams: true });

router.post('/', validate(createBoundarySchema), boundaryController.createDraftBoundary);
router.get('/', validate(farmIdParamSchema), boundaryController.listBoundaries);
router.get('/:boundaryId', validate(boundaryIdParamSchema), boundaryController.getBoundaryById);
router.post(
  '/:boundaryId/confirm',
  validate(boundaryIdParamSchema),
  boundaryController.confirmBoundary
);

export default router;
