import { jest, describe, it, expect } from '@jest/globals';
import { buildArtifactObjectKey } from '../src/modules/artifacts/artifactKey.js';
import {
  initiateArtifactUpload,
  markArtifactUploaded,
  verifyArtifact,
  markArtifactFailed,
  findStalePendingUploads,
  executeCrossServiceUpload,
  reconcileStalePendingUploads,
} from '../src/modules/artifacts/artifact.service.js';
import { RasterArtifact } from '../src/modules/artifacts/rasterArtifact.model.js';
import ApiError from '../src/utils/ApiError.js';

const FARM_ID = '111111111111111111111111';
const BOUNDARY_ID = '222222222222222222222222';

async function backdateArtifact(artifactId, minutesAgo = 120) {
  await RasterArtifact.collection.updateOne(
    { _id: artifactId },
    { $set: { createdAt: new Date(Date.now() - minutesAgo * 60 * 1000) } }
  );
}

describe('Phase 3 & 3.1 — Raster Artifact Metadata, Cross-Service Upload & Reconciliation', () => {
  it('1. Generates collision-resistant object keys without user filenames', () => {
    const key1 = buildArtifactObjectKey({
      farmId: FARM_ID,
      boundaryId: BOUNDARY_ID,
      runId: 'run-42',
      source: 'sentinel-2',
      artifactType: 'raw_band',
      artifactVersion: 1,
      contentType: 'image/tiff',
    });
    const key2 = buildArtifactObjectKey({
      farmId: FARM_ID,
      boundaryId: BOUNDARY_ID,
      runId: 'run-42',
      source: 'sentinel-2',
      artifactType: 'raw_band',
      artifactVersion: 1,
      contentType: 'image/tiff',
    });

    expect(key1).toMatch(
      new RegExp(`^farms/${FARM_ID}/boundaries/${BOUNDARY_ID}/runs/run-42/sentinel-2/raw_band/v1/.+\\.tif$`)
    );
    expect(key1).not.toBe(key2);
  });

  it('2. Enforces safe state transitions and prevents overwriting VERIFIED state', async () => {
    const initiated = await initiateArtifactUpload({
      farmId: FARM_ID,
      boundaryId: BOUNDARY_ID,
      runId: 'run-1',
      source: 'copernicus-dem',
      artifactType: 'dem_tile',
      contentType: 'image/tiff',
    });
    expect(initiated.status).toBe('PENDING_UPLOAD');

    const sha = 'a'.repeat(64);
    const uploaded = await markArtifactUploaded(initiated._id, {
      sizeBytes: 4096,
      checksumSha256: sha,
    });
    expect(uploaded.status).toBe('UPLOADED');

    const verified = await verifyArtifact(initiated._id, {
      expectedChecksumSha256: sha,
      expectedSizeBytes: 4096,
    });
    expect(verified.status).toBe('VERIFIED');
    expect(verified.verifiedAt).toBeTruthy();

    // Attempting to regress VERIFIED back to UPLOADED or FAILED must preserve VERIFIED
    const afterUploadRetry = await markArtifactUploaded(initiated._id, {
      sizeBytes: 999,
      checksumSha256: 'z'.repeat(64),
    });
    expect(afterUploadRetry.status).toBe('VERIFIED');
    expect(afterUploadRetry.sizeBytes).toBe(4096);

    const afterFailAttempt = await markArtifactFailed(initiated._id, 'Should not overwrite verified');
    expect(afterFailAttempt.status).toBe('VERIFIED');
  });

  it('3. Rejects duplicate objectKey initiation with 409', async () => {
    const fixedKey = `farms/${FARM_ID}/boundaries/${BOUNDARY_ID}/runs/r1/sentinel-2/raw_band/v1/fixed.tif`;
    await initiateArtifactUpload({
      farmId: FARM_ID,
      boundaryId: BOUNDARY_ID,
      source: 'sentinel-2',
      artifactType: 'raw_band',
      objectKey: fixedKey,
    });

    await expect(
      initiateArtifactUpload({
        farmId: FARM_ID,
        boundaryId: BOUNDARY_ID,
        source: 'sentinel-2',
        artifactType: 'raw_band',
        objectKey: fixedKey,
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'DUPLICATE_ARTIFACT_KEY' });
  });

  it('4. Executes cross-service upload contract and handles checksum mismatch', async () => {
    const sha = 'd'.repeat(64);
    const verified = await executeCrossServiceUpload({
      farmId: FARM_ID,
      boundaryId: BOUNDARY_ID,
      runId: 'run-cross-1',
      source: 'sentinel-2',
      artifactType: 'raw_band',
      expectedSizeBytes: 2048,
      expectedChecksumSha256: sha,
      uploadFn: async (approvedKey) => ({
        objectKey: approvedKey,
        contentType: 'image/tiff',
        sizeBytes: 2048,
        checksumSha256: sha,
      }),
    });

    expect(verified.status).toBe('VERIFIED');

    // Checksum mismatch marks artifact FAILED
    await expect(
      executeCrossServiceUpload({
        farmId: FARM_ID,
        boundaryId: BOUNDARY_ID,
        runId: 'run-cross-bad',
        source: 'sentinel-2',
        artifactType: 'raw_band',
        expectedSizeBytes: 2048,
        expectedChecksumSha256: 'e'.repeat(64),
        uploadFn: async (approvedKey) => ({
          objectKey: approvedKey,
          contentType: 'image/tiff',
          sizeBytes: 2048,
          checksumSha256: 'f'.repeat(64),
        }),
      })
    ).rejects.toMatchObject({ statusCode: 422, code: 'CHECKSUM_MISMATCH' });
  });

  it('5. Reconciles stale PENDING_UPLOAD when object exists, is missing, or storage is unavailable', async () => {
    // (a) Existing object -> VERIFIED
    const recoverable = await initiateArtifactUpload({
      farmId: FARM_ID,
      boundaryId: BOUNDARY_ID,
      source: 'sentinel-2',
      artifactType: 'raw_band',
      expectedSizeBytes: 8192,
    });
    await backdateArtifact(recoverable._id, 120);

    // (b) Missing object -> FAILED
    const missing = await initiateArtifactUpload({
      farmId: FARM_ID,
      boundaryId: BOUNDARY_ID,
      source: 'sentinel-2',
      artifactType: 'raw_band',
    });
    await backdateArtifact(missing._id, 120);

    // (c) Storage unavailable -> preserved as PENDING_UPLOAD
    const unavailable = await initiateArtifactUpload({
      farmId: FARM_ID,
      boundaryId: BOUNDARY_ID,
      source: 'copernicus-dem',
      artifactType: 'dem_tile',
    });
    await backdateArtifact(unavailable._id, 120);

    const staleList = await findStalePendingUploads(60, 25);
    expect(staleList).toHaveLength(3);

    const mockStorageClient = {
      getStorageObjectMetadata: jest.fn(async (key) => {
        if (key === recoverable.objectKey) {
          return { data: { objectKey: key, sizeBytes: 8192, contentType: 'image/tiff' } };
        }
        if (key === missing.objectKey) {
          throw new ApiError(404, 'Object not found', 'STORAGE_OBJECT_NOT_FOUND');
        }
        throw new ApiError(503, 'Storage unavailable', 'STORAGE_UNAVAILABLE');
      }),
    };

    const summary = await reconcileStalePendingUploads({
      staleThresholdMinutes: 60,
      batchSize: 25,
      storageClient: mockStorageClient,
    });

    expect(summary.scanned).toBe(3);
    expect(summary.verified).toBe(1);
    expect(summary.failedMissing).toBe(1);
    expect(summary.preservedUnavailable).toBe(1);

    const [docA, docB, docC] = await Promise.all([
      RasterArtifact.findById(recoverable._id).lean(),
      RasterArtifact.findById(missing._id).lean(),
      RasterArtifact.findById(unavailable._id).lean(),
    ]);

    expect(docA.status).toBe('VERIFIED');
    expect(docB.status).toBe('FAILED');
    expect(docC.status).toBe('PENDING_UPLOAD');
    expect(docC.reconciliationLockUntil).toBeNull();
  });

  it('6. Protects against concurrent reconciliation workers processing the same artifact', async () => {
    const artifact = await initiateArtifactUpload({
      farmId: FARM_ID,
      boundaryId: BOUNDARY_ID,
      source: 'sentinel-2',
      artifactType: 'raw_band',
      expectedSizeBytes: 512,
    });
    await backdateArtifact(artifact._id, 120);

    let callCount = 0;
    const slowStorageClient = {
      getStorageObjectMetadata: jest.fn(async (key) => {
        callCount += 1;
        await new Promise((r) => setTimeout(r, 40));
        return { data: { objectKey: key, sizeBytes: 512, contentType: 'image/tiff' } };
      }),
    };

    const [res1, res2] = await Promise.all([
      reconcileStalePendingUploads({
        staleThresholdMinutes: 60,
        workerId: 'worker-1',
        storageClient: slowStorageClient,
      }),
      reconcileStalePendingUploads({
        staleThresholdMinutes: 60,
        workerId: 'worker-2',
        storageClient: slowStorageClient,
      }),
    ]);

    expect(res1.verified + res2.verified).toBe(1);
    expect(callCount).toBe(1);
  });

  it('7. Recovers via reconciliation when upload succeeds but MongoDB update fails', async () => {
    const spy = jest.spyOn(RasterArtifact, 'findOneAndUpdate').mockRejectedValueOnce(
      new Error('Simulated MongoDB write outage after S3 upload')
    );

    let uploadedKey;
    await expect(
      executeCrossServiceUpload({
        farmId: FARM_ID,
        boundaryId: BOUNDARY_ID,
        source: 'sentinel-2',
        artifactType: 'raw_band',
        expectedSizeBytes: 1024,
        uploadFn: async (key) => {
          uploadedKey = key;
          return {
            objectKey: key,
            contentType: 'image/tiff',
            sizeBytes: 1024,
            checksumSha256: 'a'.repeat(64),
          };
        },
      })
    ).rejects.toThrow('Simulated MongoDB write outage');

    spy.mockRestore();

    // Record remains PENDING_UPLOAD; backdate and reconcile
    const pendingDoc = await RasterArtifact.findOne({ objectKey: uploadedKey }).lean();
    expect(pendingDoc.status).toBe('PENDING_UPLOAD');
    await backdateArtifact(pendingDoc._id, 120);

    const summary = await reconcileStalePendingUploads({
      staleThresholdMinutes: 60,
      storageClient: {
        getStorageObjectMetadata: async (key) => ({
          data: { objectKey: key, sizeBytes: 1024, contentType: 'image/tiff' },
        }),
      },
    });

    expect(summary.verified).toBe(1);
    const recovered = await RasterArtifact.findById(pendingDoc._id).lean();
    expect(recovered.status).toBe('VERIFIED');
  });
});
