import { FarmCropCycle } from './farmCropCycle.model.js';
import { FarmBoundary } from '../boundaries/farmBoundary.model.js';
import { verifyFarmOwnership } from '../farms/farm.service.js';
import ApiError from '../../utils/ApiError.js';

const ALLOWED_TRANSITIONS = {
  planned: new Set(['active', 'cancelled']),
  active: new Set(['harvested', 'cancelled']),
  harvested: new Set([]),
  cancelled: new Set([]),
};

function validateDates(plantingDate, expectedHarvestDate) {
  const plant = new Date(plantingDate);
  if (Number.isNaN(plant.getTime())) {
    throw new ApiError(400, 'Invalid plantingDate', 'INVALID_CROP_DATES');
  }
  if (expectedHarvestDate) {
    const harvest = new Date(expectedHarvestDate);
    if (Number.isNaN(harvest.getTime())) {
      throw new ApiError(400, 'Invalid expectedHarvestDate', 'INVALID_CROP_DATES');
    }
    if (harvest <= plant) {
      throw new ApiError(
        400,
        'expectedHarvestDate must be after plantingDate',
        'INVALID_CROP_DATES'
      );
    }
  }
}

export async function createCropCycle({
  farmId,
  ownerId,
  boundaryId,
  cropName,
  cropFamily = 'unspecified',
  plantingDate,
  expectedHarvestDate = null,
  season = '',
  status = 'planned',
}) {
  const farm = await verifyFarmOwnership(farmId, ownerId);
  const targetBoundaryId = boundaryId || farm.currentBoundaryId;

  if (!targetBoundaryId) {
    throw new ApiError(
      400,
      'A confirmed farm boundary is required before recording a crop cycle',
      'CONFIRMED_BOUNDARY_REQUIRED'
    );
  }

  const boundary = await FarmBoundary.findOne({
    _id: targetBoundaryId,
    farmId: farm._id,
  }).lean();
  if (!boundary) {
    throw new ApiError(404, 'Boundary not found for this farm', 'BOUNDARY_NOT_FOUND');
  }
  if (boundary.status !== 'confirmed') {
    throw new ApiError(
      400,
      'Crop cycles can only be recorded for a confirmed farm boundary',
      'CONFIRMED_BOUNDARY_REQUIRED'
    );
  }

  validateDates(plantingDate, expectedHarvestDate);

  if (status === 'active') {
    const existingActive = await FarmCropCycle.findOne({
      farmId: farm._id,
      boundaryId: boundary._id,
      status: 'active',
    }).lean();
    if (existingActive) {
      throw new ApiError(
        409,
        'An active crop cycle already exists for this farm boundary. Update or harvest it first.',
        'DUPLICATE_ACTIVE_CROP_CYCLE'
      );
    }
  }

  try {
    const created = await FarmCropCycle.create({
      farmId: farm._id,
      boundaryId: boundary._id,
      cropName,
      cropFamily,
      plantingDate: new Date(plantingDate),
      expectedHarvestDate: expectedHarvestDate ? new Date(expectedHarvestDate) : null,
      season,
      status,
      dataType: 'farmer_reported',
      recordedBy: ownerId,
    });
    return created.toObject();
  } catch (err) {
    if (err.code === 11000) {
      throw new ApiError(
        409,
        'An active crop cycle already exists for this farm boundary',
        'DUPLICATE_ACTIVE_CROP_CYCLE'
      );
    }
    throw err;
  }
}

export async function listCropCycles(farmId, ownerId, { status } = {}) {
  await verifyFarmOwnership(farmId, ownerId);
  const filter = { farmId };
  if (status) {
    filter.status = status;
  }
  return FarmCropCycle.find(filter).sort({ plantingDate: -1, createdAt: -1 }).lean();
}

export async function updateCropCycle(farmId, cycleId, ownerId, updates) {
  await verifyFarmOwnership(farmId, ownerId);

  const cycle = await FarmCropCycle.findOne({ _id: cycleId, farmId });
  if (!cycle) {
    throw new ApiError(404, 'Crop cycle not found for this farm', 'CROP_CYCLE_NOT_FOUND');
  }

  const boundary = await FarmBoundary.findOne({
    _id: cycle.boundaryId,
    farmId,
  }).lean();
  if (!boundary) {
    throw new ApiError(404, 'Associated boundary not found for this farm', 'BOUNDARY_NOT_FOUND');
  }

  if (updates.status && updates.status !== cycle.status) {
    const allowed = ALLOWED_TRANSITIONS[cycle.status] || new Set();
    if (!allowed.has(updates.status)) {
      throw new ApiError(
        409,
        `Cannot transition crop cycle from "${cycle.status}" to "${updates.status}"`,
        'INVALID_CROP_STATUS_TRANSITION'
      );
    }

    if (updates.status === 'active') {
      const otherActive = await FarmCropCycle.findOne({
        farmId,
        boundaryId: cycle.boundaryId,
        status: 'active',
        _id: { $ne: cycle._id },
      }).lean();
      if (otherActive) {
        throw new ApiError(
          409,
          'Another active crop cycle already exists for this farm boundary',
          'DUPLICATE_ACTIVE_CROP_CYCLE'
        );
      }
    }
    cycle.status = updates.status;
  }

  const nextPlanting = updates.plantingDate ?? cycle.plantingDate;
  const nextHarvest =
    updates.expectedHarvestDate !== undefined
      ? updates.expectedHarvestDate
      : cycle.expectedHarvestDate;
  validateDates(nextPlanting, nextHarvest);

  if (updates.cropName !== undefined) cycle.cropName = updates.cropName;
  if (updates.cropFamily !== undefined) cycle.cropFamily = updates.cropFamily;
  if (updates.plantingDate !== undefined) cycle.plantingDate = new Date(updates.plantingDate);
  if (updates.expectedHarvestDate !== undefined) {
    cycle.expectedHarvestDate = updates.expectedHarvestDate
      ? new Date(updates.expectedHarvestDate)
      : null;
  }
  if (updates.season !== undefined) cycle.season = updates.season;

  await cycle.save();
  return cycle.toObject();
}
