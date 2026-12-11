import mongoose from 'mongoose';
import { Farm } from '../farms/farm.model.js';
import { FarmBoundary } from './farmBoundary.model.js';
import { verifyFarmOwnership } from '../farms/farm.service.js';
import { validateAndMeasurePolygon } from '../../utils/geometry.js';
import ApiError from '../../utils/ApiError.js';

export async function createDraftBoundary({
  farmId,
  userId,
  geometry,
  captureMethod = 'manual',
}) {
  await verifyFarmOwnership(farmId, userId);

  const { areaSqMeters, perimeterMeters } = validateAndMeasurePolygon(geometry);

  const latestBoundary = await FarmBoundary.findOne({ farmId })
    .sort({ version: -1 })
    .select('version')
    .lean();

  const nextVersion = latestBoundary ? latestBoundary.version + 1 : 1;

  const boundary = await FarmBoundary.create({
    farmId,
    version: nextVersion,
    geometry,
    areaSqMeters,
    perimeterMeters,
    captureMethod,
    status: 'draft',
    createdBy: userId,
  });

  return boundary;
}

export async function listBoundaries(farmId, userId) {
  await verifyFarmOwnership(farmId, userId);
  return FarmBoundary.find({ farmId }).sort({ version: -1 }).lean();
}

export async function getBoundaryById(farmId, boundaryId, userId) {
  await verifyFarmOwnership(farmId, userId);

  const boundary = await FarmBoundary.findOne({ _id: boundaryId, farmId }).lean();
  if (!boundary) {
    throw new ApiError(404, 'Boundary not found for this farm', 'BOUNDARY_NOT_FOUND');
  }

  return boundary;
}

export async function confirmBoundary({ farmId, boundaryId, userId }) {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const farm = await verifyFarmOwnership(farmId, userId, session);

    const draftBoundary = await FarmBoundary.findOne({
      _id: boundaryId,
      farmId: farm._id,
    }).session(session);

    if (!draftBoundary) {
      throw new ApiError(404, 'Boundary not found for this farm', 'BOUNDARY_NOT_FOUND');
    }

    if (draftBoundary.status !== 'draft') {
      throw new ApiError(
        409,
        `Boundary version ${draftBoundary.version} cannot be confirmed because its status is "${draftBoundary.status}"`,
        'BOUNDARY_ALREADY_FINALIZED'
      );
    }

    validateAndMeasurePolygon(draftBoundary.geometry);

    await FarmBoundary.updateMany(
      {
        farmId: farm._id,
        status: 'confirmed',
        _id: { $ne: draftBoundary._id },
      },
      {
        $set: { status: 'superseded' },
      },
      { session }
    );

    const confirmedAt = new Date();
    const confirmUpdate = await FarmBoundary.updateOne(
      {
        _id: draftBoundary._id,
        farmId: farm._id,
        status: 'draft',
      },
      {
        $set: {
          status: 'confirmed',
          confirmedAt,
        },
      },
      { session }
    );

    if (confirmUpdate.modifiedCount !== 1) {
      throw new ApiError(
        409,
        'Boundary confirmation conflicted with a concurrent update',
        'CONCURRENT_CONFIRMATION_CONFLICT'
      );
    }

    const nextFarmStatus = farm.status === 'draft' ? 'active' : farm.status;
    await Farm.updateOne(
      { _id: farm._id },
      {
        $set: {
          currentBoundaryId: draftBoundary._id,
          status: nextFarmStatus,
        },
      },
      { session }
    );

    await session.commitTransaction();

    const [updatedFarm, confirmedBoundary] = await Promise.all([
      Farm.findById(farm._id).lean(),
      FarmBoundary.findById(draftBoundary._id).lean(),
    ]);

    return {
      farm: updatedFarm,
      boundary: confirmedBoundary,
    };
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
}
