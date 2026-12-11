import { Farm } from '../farms/farm.model.js';
import { FarmBoundary } from '../boundaries/farmBoundary.model.js';
import { InformationGatheringRun } from './informationGatheringRun.model.js';
import { Sentinel2Provider } from './providers/sentinel2.provider.js';
import { AgroMonitoringProvider } from './providers/agroMonitoring.provider.js';
import { CopernicusDemProvider } from './providers/copernicusDem.provider.js';
import { PermanentJobError, TransientJobError } from '../../workers/errors.js';
import logger from '../../utils/logger.js';

function mapProviderFailure(err) {
  return {
    status: 'failed',
    message: err?.message || 'Provider collection failed',
    errorCode: err?.code || 'PROVIDER_ERROR',
    retryable: Boolean(err?.retryable),
    observationIds: [],
    artifactIds: [],
  };
}

export async function runInformationGathering(
  { farmId, boundaryId, triggeredBy, requestId, idempotencyKey: explicitIdempotencyKey = null },
  {
    attemptsMade = 0,
    maxAttempts = 4,
    providers,
  } = {}
) {
  const farm = await Farm.findById(farmId).lean();
  if (!farm) {
    throw new PermanentJobError(`Farm ${farmId} not found`, 'FARM_NOT_FOUND');
  }

  const boundary = await FarmBoundary.findOne({ _id: boundaryId, farmId: farm._id }).lean();
  if (!boundary) {
    throw new PermanentJobError(
      `Boundary ${boundaryId} not found for farm ${farmId}`,
      'BOUNDARY_NOT_FOUND'
    );
  }

  if (
    boundary.status !== 'confirmed' ||
    !farm.currentBoundaryId ||
    String(farm.currentBoundaryId) !== String(boundary._id)
  ) {
    throw new PermanentJobError(
      'Information gathering requires the current confirmed farm boundary',
      'NON_CURRENT_OR_UNCONFIRMED_BOUNDARY'
    );
  }

  const idempotencyKey = explicitIdempotencyKey || `ig_${farmId}_${boundaryId}_${requestId}`;

  let run = await InformationGatheringRun.findOne({
    $or: [{ idempotencyKey }, { farmId: farm._id, boundaryId: boundary._id, requestId }],
  });
  if (run && run.status === 'COMPLETED') {
    logger.info({ runId: run._id, requestId }, 'Information gathering run already completed');
    return run.toObject();
  }

  if (!run) {
    run = await InformationGatheringRun.create({
      farmId: farm._id,
      boundaryId: boundary._id,
      boundaryVersion: boundary.version,
      requestId,
      idempotencyKey,
      triggeredBy,
      status: 'RUNNING',
      attempts: 1,
      startedAt: new Date(),
    });
  } else {
    run.status = 'RUNNING';
    run.attempts += 1;
    if (!run.startedAt) run.startedAt = new Date();
    await run.save();
  }

  const activeProviders = providers || {
    sentinel2: new Sentinel2Provider(),
    agroMonitoring: new AgroMonitoringProvider(),
    copernicusDem: new CopernicusDemProvider(),
  };

  const context = { farm, boundary, runId: run._id, requestId };

  const executeOrReuse = async (key, provider) => {
    const prior = run.providerOutcomes?.[key];
    if (prior && (prior.status === 'completed' || prior.status === 'reused')) {
      return {
        status: prior.status,
        message: prior.message,
        observationIds: prior.observationIds || [],
        artifactIds: prior.artifactIds || [],
      };
    }
    return provider.collect(context);
  };

  const [s2Res, agroRes, demRes] = await Promise.allSettled([
    executeOrReuse('sentinel2', activeProviders.sentinel2),
    executeOrReuse('agroMonitoring', activeProviders.agroMonitoring),
    executeOrReuse('copernicusDem', activeProviders.copernicusDem),
  ]);

  const outcomes = {
    sentinel2:
      s2Res.status === 'fulfilled' ? s2Res.value : mapProviderFailure(s2Res.reason),
    agroMonitoring:
      agroRes.status === 'fulfilled' ? agroRes.value : mapProviderFailure(agroRes.reason),
    copernicusDem:
      demRes.status === 'fulfilled' ? demRes.value : mapProviderFailure(demRes.reason),
  };

  const outcomeList = Object.values(outcomes);
  const usableCount = outcomeList.filter(
    (o) => o.status === 'completed' || o.status === 'reused'
  ).length;
  const failedList = outcomeList.filter((o) => o.status === 'failed');
  const anyRetryable = failedList.some((o) => o.retryable);

  let finalStatus = 'PARTIAL_SUCCESS';
  if (failedList.length === 0 && usableCount > 0) {
    finalStatus = 'COMPLETED';
  } else if (usableCount === 0 && failedList.length > 0) {
    finalStatus =
      anyRetryable && attemptsMade + 1 < maxAttempts ? 'RETRYING' : 'FAILED';
  }

  run.providerOutcomes = outcomes;
  run.status = finalStatus;
  if (finalStatus === 'COMPLETED' || finalStatus === 'PARTIAL_SUCCESS' || finalStatus === 'FAILED') {
    run.completedAt = new Date();
  }
  await run.save();

  if (finalStatus === 'RETRYING') {
    throw new TransientJobError(
      'All providers failed with transient errors; scheduling retry',
      'ALL_PROVIDERS_TRANSIENT_FAILURE'
    );
  }

  if (finalStatus === 'FAILED' && !anyRetryable) {
    throw new PermanentJobError(
      'All providers failed with non-retryable errors',
      'ALL_PROVIDERS_PERMANENT_FAILURE'
    );
  }

  return run.toObject();
}
