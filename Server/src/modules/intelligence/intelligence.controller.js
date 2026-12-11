import crypto from 'crypto';
import asyncHandler from '../../utils/asyncHandler.js';
import { verifyFarmOwnership } from '../farms/farm.service.js';
import { FarmBoundary } from '../boundaries/farmBoundary.model.js';
import { getQueue } from '../../queues/queueRegistry.js';
import { QUEUE_NAMES, JOB_NAMES } from '../../queues/queueNames.js';
import { checkRedisReadiness } from '../../config/redis.js';
import {
  generateIntelligenceSnapshot,
  getCurrentIntelligenceSnapshot,
  listIntelligenceSnapshots,
} from './intelligence.service.js';
import ApiError from '../../utils/ApiError.js';

const QUEUE_OP_TIMEOUT_MS = 3000;

async function withQueueTimeout(promise, label, timeoutMs = QUEUE_OP_TIMEOUT_MS) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new ApiError(
              503,
              `Intelligence processing queue timed out during ${label}`,
              'QUEUE_UNAVAILABLE'
            )
          );
        }, timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export const triggerIntelligenceGeneration = asyncHandler(async (req, res) => {
  const farm = await verifyFarmOwnership(req.params.farmId, req.user.id);
  if (!farm.currentBoundaryId) {
    throw new ApiError(
      400,
      'A confirmed farm boundary is required before generating farm intelligence',
      'CONFIRMED_BOUNDARY_REQUIRED'
    );
  }

  if (req.body?.executeSync) {
    const snapshot = await generateIntelligenceSnapshot({
      farmId: String(farm._id),
      ownerId: String(req.user.id),
    });
    return res.status(201).json({
      success: true,
      mode: 'sync',
      data: snapshot,
    });
  }

  const redisReady = await checkRedisReadiness();
  if (!redisReady || redisReady.status !== 'up') {
    throw new ApiError(
      503,
      'Intelligence processing queue is unavailable: Redis is not ready',
      'QUEUE_UNAVAILABLE'
    );
  }

  const boundary = await FarmBoundary.findById(farm.currentBoundaryId)
    .select('version')
    .lean();
  const boundaryVersion = boundary?.version ?? 1;
  const forceRefresh = Boolean(req.body?.forceRefresh);
  const explicitKey =
    req.headers['idempotency-key'] ||
    req.headers['x-request-id'] ||
    req.body?.idempotencyKey ||
    null;

  const requestId = explicitKey
    ? String(explicitKey).trim()
    : forceRefresh
      ? crypto.randomUUID()
      : `v${boundaryVersion}`;

  const queue = getQueue(QUEUE_NAMES.INTELLIGENCE_PROCESSING);
  const jobId = `intel_${farm._id}_${farm.currentBoundaryId}_${requestId}`;

  const existingJob = await withQueueTimeout(queue.getJob(jobId), 'job lookup');
  if (existingJob) {
    const state = await withQueueTimeout(existingJob.getState(), 'job state lookup');
    if (state !== 'failed') {
      return res.status(200).json({
        success: true,
        reused: true,
        data: {
          jobId: existingJob.id,
          queueName: QUEUE_NAMES.INTELLIGENCE_PROCESSING,
          farmId: String(farm._id),
          boundaryId: String(farm.currentBoundaryId),
          status: mapBullStateToStatus(state, existingJob.returnvalue),
        },
      });
    }
    await withQueueTimeout(existingJob.remove().catch(() => {}), 'failed job cleanup');
  }

  const job = await withQueueTimeout(
    queue.add(
      JOB_NAMES.GENERATE_INTELLIGENCE_SNAPSHOT,
      {
        farmId: String(farm._id),
        boundaryId: String(farm.currentBoundaryId),
        requestId: String(requestId),
      },
      { jobId }
    ),
    'job enqueue'
  );

  res.status(202).json({
    success: true,
    reused: false,
    data: {
      jobId: job.id,
      queueName: QUEUE_NAMES.INTELLIGENCE_PROCESSING,
      farmId: String(farm._id),
      boundaryId: String(farm.currentBoundaryId),
      status: 'QUEUED',
    },
  });
});

function mapBullStateToStatus(bullState, returnvalue) {
  if (bullState === 'completed') {
    if (returnvalue?.status === 'partial') return 'PARTIAL_SUCCESS';
    return 'COMPLETED';
  }
  if (bullState === 'failed') return 'FAILED';
  if (bullState === 'active') return 'PROCESSING';
  return 'QUEUED';
}

export const getIntelligenceJobStatus = asyncHandler(async (req, res) => {
  const farm = await verifyFarmOwnership(req.params.farmId, req.user.id);
  const redisReady = await checkRedisReadiness();
  if (!redisReady || redisReady.status !== 'up') {
    throw new ApiError(
      503,
      'Intelligence processing queue is unavailable: Redis is not ready',
      'QUEUE_UNAVAILABLE'
    );
  }

  const queue = getQueue(QUEUE_NAMES.INTELLIGENCE_PROCESSING);
  const job = await queue.getJob(req.params.jobId);
  if (!job || String(job.data?.farmId) !== String(farm._id)) {
    throw new ApiError(404, 'Intelligence job not found for this farm', 'JOB_NOT_FOUND');
  }

  const state = await job.getState();
  const status = mapBullStateToStatus(state, job.returnvalue);

  res.status(200).json({
    success: true,
    data: {
      jobId: job.id,
      queueName: QUEUE_NAMES.INTELLIGENCE_PROCESSING,
      farmId: String(farm._id),
      boundaryId: String(job.data?.boundaryId || ''),
      status,
      snapshotId: job.returnvalue?._id ? String(job.returnvalue._id) : null,
      snapshotVersion: job.returnvalue?.snapshotVersion ?? null,
      failedReason: state === 'failed' ? job.failedReason || 'Intelligence job failed' : null,
    },
  });
});

export const getCurrentIntelligence = asyncHandler(async (req, res) => {
  const snapshot = await getCurrentIntelligenceSnapshot(req.params.farmId, req.user.id);
  res.status(200).json({
    success: true,
    data: snapshot,
  });
});

export const getIntelligenceHistory = asyncHandler(async (req, res) => {
  const snapshots = await listIntelligenceSnapshots(req.params.farmId, req.user.id);
  res.status(200).json({
    success: true,
    data: snapshots,
  });
});
