import express from 'express';
import validate from '../../middlewares/validate.middleware.js';
import {
  createFarmSchema,
  updateFarmSchema,
  farmIdParamSchema,
  resolveLocationSchema,
} from '../../validators/farm.validator.js';
import * as farmController from './farm.controller.js';

const router = express.Router();

router.post('/resolve-location', validate(resolveLocationSchema), farmController.resolveLocation);
router.post('/', validate(createFarmSchema), farmController.createFarm);
router.get('/', farmController.listFarms);
router.get('/:farmId', validate(farmIdParamSchema), farmController.getFarmById);
router.patch('/:farmId', validate(updateFarmSchema), farmController.updateFarm);

export default router;
