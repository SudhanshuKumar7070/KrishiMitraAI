import asyncHandler from '../../utils/asyncHandler.js';
import * as boundaryService from './boundary.service.js';

export const createDraftBoundary = asyncHandler(async (req, res) => {
  const boundary = await boundaryService.createDraftBoundary({
    farmId: req.params.farmId,
    userId: req.user.id,
    geometry: req.body.geometry,
    captureMethod: req.body.captureMethod,
  });

  res.status(201).json({
    success: true,
    data: boundary,
  });
});

export const listBoundaries = asyncHandler(async (req, res) => {
  const boundaries = await boundaryService.listBoundaries(req.params.farmId, req.user.id);

  res.status(200).json({
    success: true,
    data: boundaries,
  });
});

export const getBoundaryById = asyncHandler(async (req, res) => {
  const boundary = await boundaryService.getBoundaryById(
    req.params.farmId,
    req.params.boundaryId,
    req.user.id
  );

  res.status(200).json({
    success: true,
    data: boundary,
  });
});

export const confirmBoundary = asyncHandler(async (req, res) => {
  const result = await boundaryService.confirmBoundary({
    farmId: req.params.farmId,
    boundaryId: req.params.boundaryId,
    userId: req.user.id,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});
