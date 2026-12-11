import asyncHandler from '../../utils/asyncHandler.js';
import * as cropCycleService from './cropCycle.service.js';

export const createCropCycle = asyncHandler(async (req, res) => {
  const cycle = await cropCycleService.createCropCycle({
    farmId: req.params.farmId,
    ownerId: req.user.id,
    ...req.body,
  });

  res.status(201).json({
    success: true,
    data: cycle,
  });
});

export const listCropCycles = asyncHandler(async (req, res) => {
  const cycles = await cropCycleService.listCropCycles(req.params.farmId, req.user.id, {
    status: req.query.status,
  });

  res.status(200).json({
    success: true,
    data: cycles,
  });
});

export const updateCropCycle = asyncHandler(async (req, res) => {
  const cycle = await cropCycleService.updateCropCycle(
    req.params.farmId,
    req.params.cycleId,
    req.user.id,
    req.body
  );

  res.status(200).json({
    success: true,
    data: cycle,
  });
});
