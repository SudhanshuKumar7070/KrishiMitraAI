import asyncHandler from '../../utils/asyncHandler.js';
import {
  generateSoilHealthAssessment,
  getLatestSoilHealthAssessment,
  listSoilHealthAssessments,
} from './soilHealth.service.js';

export const requestSoilHealthAssessment = asyncHandler(async (req, res) => {
  const forceRefresh = Boolean(req.body?.forceRefresh);
  const result = await generateSoilHealthAssessment({
    farmId: req.params.farmId,
    ownerId: req.user.id,
    forceRefresh,
  });

  res.status(result.cached ? 200 : 201).json({
    success: true,
    cached: result.cached,
    data: result.assessment,
  });
});

export const getLatestAssessment = asyncHandler(async (req, res) => {
  const assessment = await getLatestSoilHealthAssessment(req.params.farmId, req.user.id);
  res.status(200).json({
    success: true,
    data: assessment,
  });
});

export const getAssessmentHistory = asyncHandler(async (req, res) => {
  const assessments = await listSoilHealthAssessments(req.params.farmId, req.user.id);
  res.status(200).json({
    success: true,
    data: assessments,
  });
});
