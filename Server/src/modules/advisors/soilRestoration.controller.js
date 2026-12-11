import asyncHandler from '../../utils/asyncHandler.js';
import {
  generateSoilRestorationRecommendations,
  getLatestSoilRestorationRecommendation,
  listSoilRestorationRecommendations,
} from './soilRestoration.service.js';

export const requestSoilRestorationRecommendations = asyncHandler(async (req, res) => {
  const result = await generateSoilRestorationRecommendations({
    farmId: req.params.farmId,
    ownerId: req.user.id,
    focusArea: req.body?.focusArea || null,
    forceRefresh: Boolean(req.body?.forceRefresh),
  });

  res.status(result.cached ? 200 : 201).json({
    success: true,
    cached: result.cached,
    data: result.recommendation,
  });
});

export const getLatestRecommendation = asyncHandler(async (req, res) => {
  const rec = await getLatestSoilRestorationRecommendation(req.params.farmId, req.user.id);
  res.status(200).json({
    success: true,
    data: rec,
  });
});

export const getRecommendationHistory = asyncHandler(async (req, res) => {
  const recs = await listSoilRestorationRecommendations(req.params.farmId, req.user.id);
  res.status(200).json({
    success: true,
    data: recs,
  });
});
