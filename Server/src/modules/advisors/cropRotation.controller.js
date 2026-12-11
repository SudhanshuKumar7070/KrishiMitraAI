import asyncHandler from '../../utils/asyncHandler.js';
import {
  generateCropRotationRecommendations,
  getLatestCropRotationRecommendation,
  listCropRotationRecommendations,
} from './cropRotation.service.js';

export const requestCropRotationRecommendations = asyncHandler(async (req, res) => {
  const result = await generateCropRotationRecommendations({
    farmId: req.params.farmId,
    ownerId: req.user.id,
    currentCrop: req.body?.currentCrop,
    season: req.body?.season,
    forceRefresh: Boolean(req.body?.forceRefresh),
  });

  res.status(result.cached ? 200 : 201).json({
    success: true,
    cached: result.cached,
    data: result.recommendation,
  });
});

export const getLatestRecommendation = asyncHandler(async (req, res) => {
  const rec = await getLatestCropRotationRecommendation(req.params.farmId, req.user.id);
  res.status(200).json({
    success: true,
    data: rec,
  });
});

export const getRecommendationHistory = asyncHandler(async (req, res) => {
  const recs = await listCropRotationRecommendations(req.params.farmId, req.user.id);
  res.status(200).json({
    success: true,
    data: recs,
  });
});
