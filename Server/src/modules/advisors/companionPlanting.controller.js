import asyncHandler from '../../utils/asyncHandler.js';
import {
  generateCompanionPlantingRecommendations,
  getLatestCompanionRecommendation,
  listCompanionRecommendations,
} from './companionPlanting.service.js';

export const requestCompanionRecommendations = asyncHandler(async (req, res) => {
  const result = await generateCompanionPlantingRecommendations({
    farmId: req.params.farmId,
    ownerId: req.user.id,
    cropCycleId: req.body?.cropCycleId,
    cropName: req.body?.cropName,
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
  const rec = await getLatestCompanionRecommendation(req.params.farmId, req.user.id);
  res.status(200).json({
    success: true,
    data: rec,
  });
});

export const getRecommendationHistory = asyncHandler(async (req, res) => {
  const recs = await listCompanionRecommendations(req.params.farmId, req.user.id);
  res.status(200).json({
    success: true,
    data: recs,
  });
});
