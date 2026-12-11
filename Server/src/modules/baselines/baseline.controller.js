import asyncHandler from '../../utils/asyncHandler.js';
import * as baselineService from './baseline.service.js';

export const createBaselineJob = asyncHandler(async (req, res) => {
  const baseline = await baselineService.createBaselineJob({
    farmId: req.params.farmId,
    userId: req.user.id,
    boundaryId: req.body?.boundaryId,
  });

  res.status(202).json({
    success: true,
    data: baseline,
  });
});

export const listBaselines = asyncHandler(async (req, res) => {
  const baselines = await baselineService.listBaselines(req.params.farmId, req.user.id);

  res.status(200).json({
    success: true,
    data: baselines,
  });
});

export const getBaselineJob = asyncHandler(async (req, res) => {
  const baseline = await baselineService.getBaselineJob(
    req.params.farmId,
    req.params.jobId,
    req.user.id
  );

  res.status(200).json({
    success: true,
    data: baseline,
  });
});
