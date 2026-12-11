import asyncHandler from '../../utils/asyncHandler.js';
import * as farmService from './farm.service.js';

export const createFarm = asyncHandler(async (req, res) => {
  const farm = await farmService.createFarm({
    ownerId: req.user.id,
    name: req.body.name,
    description: req.body.description,
  });

  res.status(201).json({
    success: true,
    data: farm,
  });
});

export const listFarms = asyncHandler(async (req, res) => {
  const farms = await farmService.listFarms(req.user.id);

  res.status(200).json({
    success: true,
    data: farms,
  });
});

export const getFarmById = asyncHandler(async (req, res) => {
  const farm = await farmService.getFarmById(req.params.farmId, req.user.id);

  res.status(200).json({
    success: true,
    data: farm,
  });
});

export const updateFarm = asyncHandler(async (req, res) => {
  const farm = await farmService.updateFarm(req.params.farmId, req.user.id, req.body);

  res.status(200).json({
    success: true,
    data: farm,
  });
});

export const resolveLocation = asyncHandler(async (req, res) => {
  const result = await farmService.resolveLocation({
    ownerId: req.user.id,
    latitude: req.body.latitude,
    longitude: req.body.longitude,
    accuracyMeters: req.body.accuracyMeters,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});
