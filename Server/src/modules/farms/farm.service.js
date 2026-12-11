import { Farm } from './farm.model.js';
import { FarmBoundary } from '../boundaries/farmBoundary.model.js';
import { FarmBaseline } from '../baselines/farmBaseline.model.js';
import { FarmObservation } from '../observations/farmObservation.model.js';
import ApiError from '../../utils/ApiError.js';

export const POOR_GPS_ACCURACY_METERS = 100;

export async function verifyFarmOwnership(farmId, ownerId, session = null) {
  const query = Farm.findById(farmId);
  if (session) query.session(session);
  const farm = await query;

  if (!farm) {
    throw new ApiError(404, 'Farm not found', 'FARM_NOT_FOUND');
  }

  if (!farm.ownerId.equals(ownerId)) {
    throw new ApiError(403, 'You do not have permission to access this farm', 'FORBIDDEN');
  }

  return farm;
}

export async function createFarm({ ownerId, name, description = '' }) {
  const farm = await Farm.create({
    ownerId,
    name,
    description,
    status: 'draft',
    currentBoundaryId: null,
  });

  return farm;
}

export async function listFarms(ownerId) {
  const farms = await Farm.find({ ownerId })
    .populate('currentBoundaryId')
    .sort({ updatedAt: -1 })
    .lean();

  const farmIds = farms.map((f) => f._id);
  const latestBaselines = await FarmBaseline.aggregate([
    { $match: { farmId: { $in: farmIds } } },
    { $sort: { createdAt: -1 } },
    {
      $group: {
        _id: '$farmId',
        latestBaseline: { $first: '$$ROOT' },
      },
    },
  ]);

  const baselineByFarmId = new Map(
    latestBaselines.map((item) => [String(item._id), item.latestBaseline])
  );

  return farms.map((farm) => ({
    ...farm,
    currentBoundary: farm.currentBoundaryId || null,
    latestBaseline: baselineByFarmId.get(String(farm._id)) || null,
  }));
}

export async function getFarmById(farmId, ownerId) {
  await verifyFarmOwnership(farmId, ownerId);

  const farm = await Farm.findById(farmId).populate('currentBoundaryId').lean();
  const [boundaries, baselines, observations] = await Promise.all([
    FarmBoundary.find({ farmId }).sort({ version: -1 }).lean(),
    FarmBaseline.find({ farmId }).sort({ createdAt: -1 }).lean(),
    FarmObservation.find({ farmId }).sort({ observedAt: -1 }).limit(20).lean(),
  ]);

  return {
    ...farm,
    currentBoundary: farm.currentBoundaryId || null,
    boundaries,
    baselines,
    observations,
  };
}

export async function updateFarm(farmId, ownerId, updates) {
  const farm = await verifyFarmOwnership(farmId, ownerId);

  if (updates.name !== undefined) farm.name = updates.name;
  if (updates.description !== undefined) farm.description = updates.description;
  if (updates.status !== undefined) farm.status = updates.status;

  await farm.save();
  return farm;
}

export async function resolveLocation({ ownerId, latitude, longitude, accuracyMeters }) {
  const poorGpsAccuracy =
    typeof accuracyMeters === 'number' && accuracyMeters > POOR_GPS_ACCURACY_METERS;

  const userFarms = await Farm.find({
    ownerId,
    currentBoundaryId: { $ne: null },
  })
    .select('_id name status currentBoundaryId')
    .lean();

  if (userFarms.length === 0) {
    return {
      resolution: 'NO_MATCH',
      poorGpsAccuracy,
      accuracyMeters: accuracyMeters ?? null,
      recommendedAction: poorGpsAccuracy
        ? 'CONFIRM_OR_MANUAL_SELECTION'
        : 'CREATE_NEW_FARM',
      matches: [],
    };
  }

  const confirmedBoundaryIds = userFarms.map((f) => f.currentBoundaryId);

  const intersectingBoundaries = await FarmBoundary.find({
    _id: { $in: confirmedBoundaryIds },
    status: 'confirmed',
    geometry: {
      $geoIntersects: {
        $geometry: {
          type: 'Point',
          coordinates: [longitude, latitude],
        },
      },
    },
  })
    .select('_id farmId version areaSqMeters perimeterMeters')
    .lean();

  const farmMap = new Map(userFarms.map((f) => [String(f._id), f]));
  const matches = intersectingBoundaries.map((boundary) => {
    const farm = farmMap.get(String(boundary.farmId));
    return {
      farmId: boundary.farmId,
      farmName: farm ? farm.name : 'Unknown Farm',
      boundaryId: boundary._id,
      boundaryVersion: boundary.version,
      areaSqMeters: boundary.areaSqMeters,
    };
  });

  let resolution = 'NO_MATCH';
  let recommendedAction = 'CREATE_NEW_FARM';

  if (matches.length === 1) {
    resolution = 'SINGLE_MATCH';
    recommendedAction = poorGpsAccuracy ? 'CONFIRM_SUGGESTED_FARM' : 'SELECT_FARM';
  } else if (matches.length > 1) {
    resolution = 'MULTIPLE_MATCHES';
    recommendedAction = 'CHOOSE_FROM_MATCHES';
  } else if (poorGpsAccuracy) {
    recommendedAction = 'CONFIRM_OR_MANUAL_SELECTION';
  }

  return {
    resolution,
    poorGpsAccuracy,
    accuracyMeters: accuracyMeters ?? null,
    recommendedAction,
    matches,
  };
}
