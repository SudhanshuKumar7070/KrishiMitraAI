import crypto from 'crypto';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { verifyFarmOwnership } from '../farms/farm.service.js';
import { FarmBoundary } from '../boundaries/farmBoundary.model.js';
import { InformationGatheringRun } from './informationGatheringRun.model.js';
import { runInformationGathering } from './informationGathering.service.js';
import { enqueueInformationGatheringJob } from '../../queues/queueRegistry.js';
import { checkRedisReadiness } from '../../config/redis.js';

function computePayloadHash({ farmId, boundaryId, boundaryVersion }) {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        farmId: String(farmId),
        boundaryId: String(boundaryId),
        boundaryVersion,
      })
    )
    .digest('hex');
}

export const startInformationGathering = asyncHandler(async (req, res) => {
  const { farmId } = req.params;
  const ownerId = req.user.id;
  const boundaryId = req.body?.boundaryId;
  const executeSync = Boolean(req.body?.executeSync);
  const forceRefresh = Boolean(req.body?.forceRefresh);

  const farm = await verifyFarmOwnership(farmId, ownerId);
  const targetBoundaryId = boundaryId || farm.currentBoundaryId;

  if (!targetBoundaryId) {
    throw new ApiError(
      400,
      'A confirmed farm boundary is required before starting information gathering',
      'CONFIRMED_BOUNDARY_REQUIRED'
    );
  }

  const boundary = await FarmBoundary.findOne({
    _id: targetBoundaryId,
    farmId: farm._id,
  }).lean();

  if (!boundary) {
    throw new ApiError(404, 'Target boundary not found for this farm', 'BOUNDARY_NOT_FOUND');
  }

  if (boundary.status !== 'confirmed') {
    throw new ApiError(
      400,
      'Draft or superseded boundaries cannot trigger information gathering. Please confirm the boundary first.',
      'DRAFT_BOUNDARY_NOT_ELIGIBLE'
    );
  }

  const payloadHash = computePayloadHash({
    farmId: farm._id,
    boundaryId: boundary._id,
    boundaryVersion: boundary.version,
  });

  const explicitKey =
    req.headers['idempotency-key'] ||
    req.body?.idempotencyKey ||
    req.body?.requestId ||
    null;

  let idempotencyKey;
  let requestId;

  if (explicitKey) {
    const cleanKey = String(explicitKey).trim();
    idempotencyKey = `ig_key_${cleanKey}`;
    requestId = cleanKey;
  } else if (forceRefresh) {
    requestId = `ig-${crypto.randomUUID()}`;
    idempotencyKey = `ig_${farm._id}_${boundary._id}_v${boundary.version}_${requestId}`;
  } else {
    requestId = `v${boundary.version}`;
    idempotencyKey = `ig_${farm._id}_${boundary._id}_v${boundary.version}`;
  }

  const existing = await InformationGatheringRun.findOne({ idempotencyKey }).lean();
  if (existing) {
    if (existing.payloadHash && existing.payloadHash !== payloadHash) {
      throw new ApiError(
        409,
        'Idempotency key already used with a different farm or boundary payload',
        'IDEMPOTENCY_CONFLICT'
      );
    }
    return res.status(200).json({
      success: true,
      mode: executeSync ? 'sync' : 'async',
      reused: true,
      data: {
        runId: String(existing._id),
        jobId: `ig_${existing.farmId}_${existing.boundaryId}_${existing.requestId}`,
        requestId: existing.requestId,
        idempotencyKey: existing.idempotencyKey,
        farmId: String(existing.farmId),
        boundaryId: String(existing.boundaryId),
        boundaryVersion: existing.boundaryVersion,
        status: existing.status,
        providerOutcomes: existing.providerOutcomes,
      },
    });
  }

  if (executeSync) {
    const runResult = await runInformationGathering({
      farmId: String(farm._id),
      boundaryId: String(boundary._id),
      triggeredBy: String(ownerId),
      requestId,
      idempotencyKey,
    });
    return res.status(201).json({
      success: true,
      mode: 'sync',
      reused: false,
      data: runResult,
    });
  }

  const redisReady = await checkRedisReadiness();
  if (!redisReady || redisReady.status !== 'up') {
    throw new ApiError(
      503,
      'Information gathering queue is unavailable: Redis is not ready',
      'QUEUE_UNAVAILABLE'
    );
  }

  let runDoc;
  try {
    runDoc = await InformationGatheringRun.create({
      farmId: farm._id,
      boundaryId: boundary._id,
      boundaryVersion: boundary.version,
      requestId,
      idempotencyKey,
      payloadHash,
      triggeredBy: String(ownerId),
      status: 'PENDING',
      attempts: 0,
    });
  } catch (err) {
    if (err.code === 11000) {
      const concurrent = await InformationGatheringRun.findOne({ idempotencyKey }).lean();
      if (concurrent) {
        if (concurrent.payloadHash && concurrent.payloadHash !== payloadHash) {
          throw new ApiError(
            409,
            'Idempotency key already used with a different farm or boundary payload',
            'IDEMPOTENCY_CONFLICT'
          );
        }
        return res.status(200).json({
          success: true,
          mode: 'async',
          reused: true,
          data: {
            runId: String(concurrent._id),
            jobId: `ig_${concurrent.farmId}_${concurrent.boundaryId}_${concurrent.requestId}`,
            requestId: concurrent.requestId,
            idempotencyKey: concurrent.idempotencyKey,
            farmId: String(concurrent.farmId),
            boundaryId: String(concurrent.boundaryId),
            boundaryVersion: concurrent.boundaryVersion,
            status: concurrent.status,
            providerOutcomes: concurrent.providerOutcomes,
          },
        });
      }
    }
    throw err;
  }

  try {
    const enqueued = await enqueueInformationGatheringJob({
      farmId: String(farm._id),
      boundaryId: String(boundary._id),
      triggeredBy: String(ownerId),
      requestId,
    });

    return res.status(202).json({
      success: true,
      mode: 'async',
      reused: false,
      data: {
        runId: String(runDoc._id),
        jobId: enqueued.jobId,
        requestId,
        idempotencyKey,
        farmId: String(farm._id),
        boundaryId: String(boundary._id),
        boundaryVersion: boundary.version,
        status: 'PENDING',
      },
    });
  } catch (err) {
    await InformationGatheringRun.deleteOne({ _id: runDoc._id }).catch(() => {});
    throw new ApiError(
      503,
      `Information gathering queue is unavailable: ${err.message}`,
      'QUEUE_UNAVAILABLE'
    );
  }
});

export const getLatestInformationGatheringRun = asyncHandler(async (req, res) => {
  const farm = await verifyFarmOwnership(req.params.farmId, req.user.id);
  const latest = await InformationGatheringRun.findOne({ farmId: farm._id })
    .sort({ createdAt: -1 })
    .lean();

  if (!latest) {
    throw new ApiError(404, 'No information gathering run found for this farm', 'RUN_NOT_FOUND');
  }

  res.status(200).json({
    success: true,
    data: latest,
  });
});

export const getInformationGatheringRunById = asyncHandler(async (req, res) => {
  const farm = await verifyFarmOwnership(req.params.farmId, req.user.id);
  const run = await InformationGatheringRun.findOne({
    _id: req.params.runId,
    farmId: farm._id,
  }).lean();

  if (!run) {
    throw new ApiError(404, 'Information gathering run not found', 'RUN_NOT_FOUND');
  }

  res.status(200).json({
    success: true,
    data: run,
  });
});
