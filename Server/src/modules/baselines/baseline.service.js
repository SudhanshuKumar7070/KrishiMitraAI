import crypto from 'crypto';
import { FarmBaseline } from './farmBaseline.model.js';
import { FarmBoundary } from '../boundaries/farmBoundary.model.js';
import { verifyFarmOwnership } from '../farms/farm.service.js';
import { InformationGatheringRun } from '../information-gathering/informationGatheringRun.model.js';
import { runInformationGathering } from '../information-gathering/informationGathering.service.js';
import { generateIntelligenceSnapshot } from '../intelligence/intelligence.service.js';
import { enqueueInformationGatheringJob } from '../../queues/queueRegistry.js';
import { checkRedisReadiness } from '../../config/redis.js';
import env from '../../config/env.js';
import ApiError from '../../utils/ApiError.js';

function mapProviderOutcomeToStatus(outcome, label, capability) {
  if (!outcome) {
    return {
      name: label,
      capability,
      status: 'unavailable',
      message: `${label} status is unavailable.`,
      updatedAt: new Date().toISOString(),
    };
  }
  let mappedStatus = 'unavailable';
  if (outcome.status === 'completed' || outcome.status === 'reused') {
    mappedStatus = 'completed';
  } else if (outcome.status === 'no_data') {
    mappedStatus = 'no_data';
  } else if (outcome.status === 'failed') {
    mappedStatus = 'failed';
  } else if (outcome.status === 'pending') {
    mappedStatus = 'pending';
  }
  return {
    name: label,
    capability,
    status: mappedStatus,
    message: outcome.message || `${label} status: ${outcome.status}`,
    errorCode: outcome.errorCode || null,
    updatedAt: new Date().toISOString(),
  };
}

function mapGatheringRunToBaselineView(run, boundary) {
  const outcomes = run.providerOutcomes || {};
  const providers = {
    sentinel2: mapProviderOutcomeToStatus(
      outcomes.sentinel2,
      'Sentinel-2',
      'Optical & Vegetation Imagery'
    ),
    agroMonitoring: mapProviderOutcomeToStatus(
      outcomes.agroMonitoring,
      'AgroMonitoring',
      'Weather & Soil Moisture'
    ),
    copernicusDem: mapProviderOutcomeToStatus(
      outcomes.copernicusDem,
      'Copernicus DEM',
      'Elevation & Slope'
    ),
  };

  let status = 'unavailable';
  if (run.status === 'COMPLETED') status = 'completed';
  else if (run.status === 'PARTIAL_SUCCESS') status = 'partial';
  else if (run.status === 'FAILED' || run.status === 'RETRYING') status = 'failed';
  else if (run.status === 'RUNNING' || run.status === 'PENDING') status = 'processing';

  const limitations = Object.values(providers)
    .filter((p) => p.status !== 'completed')
    .map((p) => `${p.name}: ${p.message}`);

  return {
    _id: run._id,
    farmId: run.farmId,
    boundaryId: boundary || run.boundaryId,
    version: run.boundaryVersion || 1,
    status,
    providers,
    observationIds: [
      ...(outcomes.sentinel2?.observationIds || []),
      ...(outcomes.agroMonitoring?.observationIds || []),
      ...(outcomes.copernicusDem?.observationIds || []),
    ],
    summary: null,
    findings: [],
    limitations,
    processingVersion: 'phase-4-information-gathering',
    modelVersion: 'information-gathering-v1',
    generatedAt: run.completedAt || null,
    createdAt: run.createdAt,
  };
}

/**
 * INTEGRATION POINT: External environmental providers (Sentinel-2, AgroMonitoring, Copernicus DEM).
 * In Model 1 initial setup, provider credentials and ingestion pipelines are not yet wired.
 * This helper reports honest provider availability without fabricating environmental readings.
 */
export function getInitialProviderStatuses() {
  return {
    sentinel2: {
      name: 'Sentinel-2',
      capability: 'Optical & Vegetation Imagery',
      status: 'unavailable',
      message: 'Sentinel-2 provider integration is not yet configured.',
      updatedAt: new Date().toISOString(),
    },
    agroMonitoring: {
      name: 'AgroMonitoring',
      capability: 'Weather & Soil Moisture',
      status: 'unavailable',
      message: 'AgroMonitoring provider integration is not yet configured.',
      updatedAt: new Date().toISOString(),
    },
    copernicusDem: {
      name: 'Copernicus DEM',
      capability: 'Elevation & Slope',
      status: 'unavailable',
      message: 'Copernicus DEM provider integration is not yet configured.',
      updatedAt: new Date().toISOString(),
    },
  };
}

export async function createBaselineJob({ farmId, userId, boundaryId }) {
  const farm = await verifyFarmOwnership(farmId, userId);

  const targetBoundaryId = boundaryId || farm.currentBoundaryId;
  if (!targetBoundaryId) {
    throw new ApiError(
      400,
      'A confirmed farm boundary is required before starting baseline collection',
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
      'Draft or superseded boundaries cannot trigger baseline collection. Please confirm the boundary first.',
      'DRAFT_BOUNDARY_NOT_ELIGIBLE'
    );
  }

  const requestId = `baseline-${crypto.randomUUID()}`;
  const redisReady = await checkRedisReadiness();

  if (redisReady?.status === 'up') {
    const payloadHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          farmId: String(farm._id),
          boundaryId: String(boundary._id),
          boundaryVersion: boundary.version,
        })
      )
      .digest('hex');

    const runDoc = await InformationGatheringRun.create({
      farmId: farm._id,
      boundaryId: boundary._id,
      boundaryVersion: boundary.version,
      requestId,
      idempotencyKey: requestId,
      payloadHash,
      triggeredBy: String(userId),
      status: 'PENDING',
      attempts: 0,
    });

    try {
      await enqueueInformationGatheringJob({
        farmId: String(farm._id),
        boundaryId: String(boundary._id),
        boundaryVersion: boundary.version,
        triggeredBy: String(userId),
        requestId,
      });
    } catch (err) {
      await InformationGatheringRun.findByIdAndUpdate(runDoc._id, {
        $set: {
          status: 'FAILED',
          errorMessage: `Queue enqueue failed: ${err.message}`,
          completedAt: new Date(),
        },
      }).catch(() => {});
      throw new ApiError(503, 'Failed to enqueue baseline collection job', 'QUEUE_UNAVAILABLE');
    }

    return mapGatheringRunToBaselineView(runDoc.toObject(), boundary);
  }

  if (env.nodeEnv !== 'test') {
    throw new ApiError(
      503,
      'Baseline processing queue is unavailable: Redis is not ready',
      'QUEUE_UNAVAILABLE'
    );
  }

  let runDoc = null;

  try {
    runDoc = await runInformationGathering({
      farmId: String(farm._id),
      boundaryId: String(boundary._id),
      triggeredBy: String(userId),
      requestId,
    });
  } catch (err) {
    runDoc = await InformationGatheringRun.findOne({
      farmId: farm._id,
      requestId,
    }).lean();
    if (!runDoc) {
      throw err;
    }
  }

  if (runDoc.status === 'COMPLETED' || runDoc.status === 'PARTIAL_SUCCESS') {
    try {
      await generateIntelligenceSnapshot({
        farmId: String(farm._id),
        ownerId: String(userId),
      });
    } catch {
      // Non-fatal if snapshot generation cannot complete immediately
    }
  }

  return mapGatheringRunToBaselineView(runDoc, boundary);
}

export async function listBaselines(farmId, userId) {
  await verifyFarmOwnership(farmId, userId);
  return FarmBaseline.find({ farmId })
    .populate('boundaryId', 'version areaSqMeters perimeterMeters status')
    .sort({ createdAt: -1 })
    .lean();
}

export async function getBaselineJob(farmId, jobId, userId) {
  const [, runDoc, baseline] = await Promise.all([
    verifyFarmOwnership(farmId, userId),
    InformationGatheringRun.findOne({ _id: jobId, farmId })
      .populate('boundaryId', 'version areaSqMeters perimeterMeters status')
      .lean(),
    FarmBaseline.findOne({ _id: jobId, farmId })
      .populate('boundaryId', 'version areaSqMeters perimeterMeters status')
      .lean(),
  ]);

  if (runDoc) {
    return mapGatheringRunToBaselineView(runDoc, runDoc.boundaryId);
  }

  if (!baseline) {
    throw new ApiError(404, 'Baseline job not found for this farm', 'BASELINE_JOB_NOT_FOUND');
  }

  return baseline;
}
