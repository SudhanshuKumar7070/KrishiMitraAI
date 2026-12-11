import crypto from 'crypto';
import env from '../../config/env.js';
import { RasterArtifact } from './rasterArtifact.model.js';
import { buildArtifactObjectKey } from './artifactKey.js';
import { geospatialClient } from '../../clients/geospatial.client.js';
import ApiError from '../../utils/ApiError.js';
import logger from '../../utils/logger.js';

export async function initiateArtifactUpload({
  farmId,
  boundaryId,
  runId = 'standalone',
  source,
  artifactType,
  artifactVersion = 1,
  contentType = 'image/tiff',
  processingVersion = 'v1',
  expectedSizeBytes = null,
  expectedChecksumSha256 = null,
  objectKey,
}) {
  const key =
    objectKey ||
    buildArtifactObjectKey({
      farmId,
      boundaryId,
      runId,
      source,
      artifactType,
      artifactVersion,
      contentType,
    });

  try {
    return await RasterArtifact.create({
      farmId,
      boundaryId,
      runId,
      source,
      artifactType,
      artifactVersion,
      objectKey: key,
      contentType,
      processingVersion,
      expectedSizeBytes,
      expectedChecksumSha256,
      status: 'PENDING_UPLOAD',
    });
  } catch (err) {
    if (err.code === 11000) {
      throw new ApiError(
        409,
        `Artifact metadata already exists for objectKey: ${key}`,
        'DUPLICATE_ARTIFACT_KEY'
      );
    }
    throw err;
  }
}

export async function markArtifactUploaded(artifactId, { sizeBytes, checksumSha256 }) {
  // Atomic state transition: only PENDING_UPLOAD or UPLOADED can move to UPLOADED.
  // Never overwrites a newer VERIFIED state.
  const updated = await RasterArtifact.findOneAndUpdate(
    {
      _id: artifactId,
      status: { $in: ['PENDING_UPLOAD', 'UPLOADED'] },
    },
    {
      $set: {
        sizeBytes,
        checksumSha256,
        status: 'UPLOADED',
        failureReason: null,
      },
    },
    { new: true }
  );

  if (updated) {
    return updated;
  }

  const current = await RasterArtifact.findById(artifactId);
  if (!current) {
    throw new ApiError(404, 'Artifact metadata not found', 'ARTIFACT_NOT_FOUND');
  }
  if (current.status === 'VERIFIED') {
    return current;
  }

  throw new ApiError(
    409,
    `Cannot mark artifact as UPLOADED from status "${current.status}"`,
    'INVALID_ARTIFACT_STATE'
  );
}

export async function verifyArtifact(
  artifactId,
  { expectedChecksumSha256, expectedSizeBytes } = {}
) {
  const current = await RasterArtifact.findById(artifactId);
  if (!current) {
    throw new ApiError(404, 'Artifact metadata not found', 'ARTIFACT_NOT_FOUND');
  }

  if (current.status === 'VERIFIED') {
    return current;
  }

  if (current.status !== 'UPLOADED') {
    throw new ApiError(
      409,
      `Artifact must be UPLOADED before verification (current: "${current.status}")`,
      'INVALID_ARTIFACT_STATE'
    );
  }

  const targetSha = expectedChecksumSha256 || current.expectedChecksumSha256;
  const targetSize =
    typeof expectedSizeBytes === 'number' ? expectedSizeBytes : current.expectedSizeBytes;

  if (
    targetSha &&
    (!current.checksumSha256 ||
      current.checksumSha256.toLowerCase() !== targetSha.toLowerCase())
  ) {
    await RasterArtifact.updateOne(
      { _id: artifactId, status: 'UPLOADED' },
      {
        $set: {
          status: 'FAILED',
          failureReason: 'Checksum mismatch during artifact verification',
        },
      }
    );
    throw new ApiError(422, 'Checksum mismatch during artifact verification', 'CHECKSUM_MISMATCH');
  }

  if (typeof targetSize === 'number' && current.sizeBytes !== targetSize) {
    await RasterArtifact.updateOne(
      { _id: artifactId, status: 'UPLOADED' },
      {
        $set: {
          status: 'FAILED',
          failureReason: 'File size mismatch during artifact verification',
        },
      }
    );
    throw new ApiError(422, 'File size mismatch during artifact verification', 'SIZE_MISMATCH');
  }

  const verified = await RasterArtifact.findOneAndUpdate(
    { _id: artifactId, status: 'UPLOADED' },
    {
      $set: {
        status: 'VERIFIED',
        verifiedAt: new Date(),
        failureReason: null,
        reconciliationLockUntil: null,
        reconciliationLockOwner: null,
      },
    },
    { new: true }
  );

  if (verified) {
    return verified;
  }

  const latest = await RasterArtifact.findById(artifactId);
  if (latest?.status === 'VERIFIED') {
    return latest;
  }

  throw new ApiError(
    409,
    'Concurrent state transition prevented artifact verification',
    'CONCURRENT_ARTIFACT_CONFLICT'
  );
}

export async function markArtifactFailed(artifactId, reason) {
  const updated = await RasterArtifact.findOneAndUpdate(
    {
      _id: artifactId,
      status: { $in: ['PENDING_UPLOAD', 'UPLOADED'] },
    },
    {
      $set: {
        status: 'FAILED',
        failureReason: reason || 'Artifact upload or processing failed',
        reconciliationLockUntil: null,
        reconciliationLockOwner: null,
      },
    },
    { new: true }
  );

  if (updated) {
    return updated;
  }

  const current = await RasterArtifact.findById(artifactId);
  if (!current) {
    throw new ApiError(404, 'Artifact metadata not found', 'ARTIFACT_NOT_FOUND');
  }

  return current;
}

/**
 * Cross-service upload lifecycle orchestrator:
 * 1. Node.js creates PENDING_UPLOAD metadata with server-generated objectKey.
 * 2. Python uploads object using the approved objectKey.
 * 3. Node.js validates returned metadata (objectKey, contentType, sizeBytes, checksumSha256).
 * 4. Node.js transitions PENDING_UPLOAD -> UPLOADED -> VERIFIED.
 * Note: MongoDB and S3 are NOT atomic; if metadata persistence fails after upload,
 * the S3 object is preserved for reconciliation.
 */
export async function executeCrossServiceUpload({
  farmId,
  boundaryId,
  runId = 'standalone',
  source,
  artifactType,
  artifactVersion = 1,
  contentType = 'image/tiff',
  processingVersion = 'v1',
  expectedSizeBytes = null,
  expectedChecksumSha256 = null,
  objectKey,
  uploadFn,
}) {
  const pending = await initiateArtifactUpload({
    farmId,
    boundaryId,
    runId,
    source,
    artifactType,
    artifactVersion,
    contentType,
    processingVersion,
    expectedSizeBytes,
    expectedChecksumSha256,
    objectKey,
  });

  const uploadResult = await uploadFn(pending.objectKey);

  if (!uploadResult || uploadResult.objectKey !== pending.objectKey) {
    throw new ApiError(
      502,
      'Python storage adapter returned mismatched or missing objectKey',
      'STORAGE_CONTRACT_VIOLATION'
    );
  }

  if (uploadResult.contentType && uploadResult.contentType !== pending.contentType) {
    throw new ApiError(
      502,
      'Python storage adapter returned mismatched contentType',
      'STORAGE_CONTRACT_VIOLATION'
    );
  }

  await markArtifactUploaded(pending._id, {
    sizeBytes: uploadResult.sizeBytes,
    checksumSha256: uploadResult.checksumSha256,
  });

  return verifyArtifact(pending._id, {
    expectedChecksumSha256,
    expectedSizeBytes,
  });
}

export async function findStalePendingUploads(
  olderThanMinutes = env.artifactReconciliation.staleThresholdMinutes,
  batchSize = env.artifactReconciliation.batchSize
) {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60 * 1000);
  return RasterArtifact.find({
    status: 'PENDING_UPLOAD',
    createdAt: { $lt: cutoff },
  })
    .sort({ createdAt: 1 })
    .limit(batchSize)
    .lean();
}

/**
 * Reconciles stale PENDING_UPLOAD artifacts against object storage metadata.
 * - Uses atomic lease locks to prevent concurrent reconciliation of the same artifact.
 * - Bounded by batchSize and configurable staleThresholdMinutes.
 * - Never deletes S3 objects automatically.
 * - Preserves PENDING_UPLOAD records when storage is temporarily unavailable.
 */
export async function reconcileStalePendingUploads({
  staleThresholdMinutes = env.artifactReconciliation.staleThresholdMinutes,
  batchSize = env.artifactReconciliation.batchSize,
  leaseDurationMs = 60_000,
  workerId = `reconciler-${crypto.randomUUID()}`,
  storageClient = geospatialClient,
} = {}) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - staleThresholdMinutes * 60 * 1000);

  const candidates = await RasterArtifact.find({
    status: 'PENDING_UPLOAD',
    createdAt: { $lt: cutoff },
    $or: [
      { reconciliationLockUntil: null },
      { reconciliationLockUntil: { $lt: now } },
    ],
  })
    .sort({ createdAt: 1 })
    .limit(batchSize)
    .select('_id')
    .lean();

  const summary = {
    scanned: candidates.length,
    verified: 0,
    failedMissing: 0,
    failedMismatch: 0,
    preservedUnavailable: 0,
    skippedLocked: 0,
  };

  for (const candidate of candidates) {
    const lockExpiry = new Date(Date.now() + leaseDurationMs);
    const locked = await RasterArtifact.findOneAndUpdate(
      {
        _id: candidate._id,
        status: 'PENDING_UPLOAD',
        $or: [
          { reconciliationLockUntil: null },
          { reconciliationLockUntil: { $lt: new Date() } },
        ],
      },
      {
        $set: {
          reconciliationLockUntil: lockExpiry,
          reconciliationLockOwner: workerId,
        },
      },
      { new: true }
    );

    if (!locked) {
      summary.skippedLocked += 1;
      continue;
    }

    try {
      const res = await storageClient.getStorageObjectMetadata(locked.objectKey);
      const meta = res.data;

      const sizeValid =
        typeof locked.expectedSizeBytes !== 'number' ||
        meta.sizeBytes === locked.expectedSizeBytes;

      if (!sizeValid || meta.sizeBytes <= 0) {
        await RasterArtifact.updateOne(
          { _id: locked._id, status: 'PENDING_UPLOAD', reconciliationLockOwner: workerId },
          {
            $set: {
              status: 'FAILED',
              sizeBytes: meta.sizeBytes,
              failureReason: 'Size mismatch or empty object detected during reconciliation',
              lastReconciledAt: new Date(),
              reconciliationLockUntil: null,
              reconciliationLockOwner: null,
            },
          }
        );
        summary.failedMismatch += 1;
        continue;
      }

      const verifiedUpdate = await RasterArtifact.updateOne(
        { _id: locked._id, status: 'PENDING_UPLOAD', reconciliationLockOwner: workerId },
        {
          $set: {
            status: 'VERIFIED',
            sizeBytes: meta.sizeBytes,
            verifiedAt: new Date(),
            lastReconciledAt: new Date(),
            failureReason: null,
            reconciliationLockUntil: null,
            reconciliationLockOwner: null,
          },
        }
      );

      if (verifiedUpdate.modifiedCount === 1) {
        summary.verified += 1;
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'STORAGE_OBJECT_NOT_FOUND') {
        await RasterArtifact.updateOne(
          { _id: locked._id, status: 'PENDING_UPLOAD', reconciliationLockOwner: workerId },
          {
            $set: {
              status: 'FAILED',
              failureReason: 'Confirmed missing in object storage during reconciliation',
              lastReconciledAt: new Date(),
              reconciliationLockUntil: null,
              reconciliationLockOwner: null,
            },
          }
        );
        summary.failedMissing += 1;
      } else {
        // Storage temporarily unavailable: release lock and preserve PENDING_UPLOAD
        logger.warn(
          { artifactId: locked._id, objectKey: locked.objectKey, err: err.message },
          'Storage unavailable during artifact reconciliation; preserving PENDING_UPLOAD'
        );
        await RasterArtifact.updateOne(
          { _id: locked._id, reconciliationLockOwner: workerId },
          {
            $set: {
              lastReconciledAt: new Date(),
              reconciliationLockUntil: null,
              reconciliationLockOwner: null,
            },
          }
        );
        summary.preservedUnavailable += 1;
      }
    }
  }

  return summary;
}
