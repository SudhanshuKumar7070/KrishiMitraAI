import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import mongoose from 'mongoose';
import { Farm } from '../src/modules/farms/farm.model.js';
import { FarmBoundary } from '../src/modules/boundaries/farmBoundary.model.js';
import { FarmObservation } from '../src/modules/observations/farmObservation.model.js';
import { ProviderPolygonMapping } from '../src/modules/provider-mappings/providerPolygonMapping.model.js';
import { RasterArtifact } from '../src/modules/artifacts/rasterArtifact.model.js';
import { InformationGatheringRun } from '../src/modules/information-gathering/informationGatheringRun.model.js';
import { Sentinel2Provider } from '../src/modules/information-gathering/providers/sentinel2.provider.js';
import { AgroMonitoringProvider } from '../src/modules/information-gathering/providers/agroMonitoring.provider.js';
import { CopernicusDemProvider } from '../src/modules/information-gathering/providers/copernicusDem.provider.js';
import { clearCdseTokenCache } from '../src/modules/information-gathering/providers/cdseAuth.js';
import { ProviderError } from '../src/modules/information-gathering/providers/providerErrors.js';
import { appendObservationIdempotently } from '../src/modules/information-gathering/observationWriter.js';
import { runInformationGathering } from '../src/modules/information-gathering/informationGathering.service.js';
import ApiError from '../src/utils/ApiError.js';
import env from '../src/config/env.js';
import { PermanentJobError, TransientJobError } from '../src/workers/errors.js';

const OWNER_ID = new mongoose.Types.ObjectId('111111111111111111111111');

const SAMPLE_GEOMETRY = {
  type: 'Polygon',
  coordinates: [
    [
      [72.571, 23.022],
      [72.573, 23.022],
      [72.573, 23.024],
      [72.571, 23.024],
      [72.571, 23.022],
    ],
  ],
};

async function createConfirmedFarm({ areaSqMeters = 45000, status = 'confirmed' } = {}) {
  const farm = await Farm.create({
    ownerId: OWNER_ID,
    name: 'Sabarmati Test Farm',
    status: 'active',
  });
  const boundary = await FarmBoundary.create({
    farmId: farm._id,
    version: 1,
    geometry: SAMPLE_GEOMETRY,
    areaSqMeters,
    perimeterMeters: 850,
    status,
    createdBy: OWNER_ID,
    confirmedAt: status === 'confirmed' ? new Date() : null,
  });
  if (status === 'confirmed') {
    farm.currentBoundaryId = boundary._id;
    await farm.save();
  }
  return { farm: farm.toObject(), boundary: boundary.toObject() };
}

describe('Phase 4 — External Data Provider Integrations & Orchestrator', () => {
  beforeEach(() => {
    clearCdseTokenCache();
  });

  it('1. Sentinel2Provider collects L2A raster artifact & observation, and handles no_data', async () => {
    const { farm, boundary } = await createConfirmedFarm();

    const mockFetch = jest
      .fn()
      // OAuth token
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'cdse-token-1', expires_in: 3600 }),
      })
      // STAC search
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          features: [
            {
              id: 'S2A_MSIL2A_20261201_SCENE_1',
              properties: { datetime: '2026-12-01T05:30:00Z', 'eo:cloud_cover': 8.4 },
              links: [],
            },
          ],
        }),
      });

    const mockStorageClient = {
      fetchAndUploadRaster: jest.fn(async ({ objectKey }) => ({
        data: {
          objectKey,
          contentType: 'image/tiff',
          sizeBytes: 12345,
          checksumSha256: 'a'.repeat(64),
        },
      })),
    };

    const provider = new Sentinel2Provider({
      cdseConfig: {
        clientId: 'cid',
        clientSecret: 'csec',
        tokenUrl: 'https://cdse.test/token',
        stacSearchUrl: 'https://cdse.test/stac',
        processUrl: 'https://cdse.test/process',
        maxCloudCoverPercent: 30,
        lookbackDays: 30,
      },
      fetchImpl: mockFetch,
      storageClient: mockStorageClient,
    });

    const res = await provider.collect({
      farm,
      boundary,
      runId: 'run-s2-1',
      requestId: 'req-s2-1',
    });

    expect(res.status).toBe('completed');
    expect(res.observationIds).toHaveLength(1);
    expect(res.artifactIds).toHaveLength(1);

    const artifact = await RasterArtifact.findById(res.artifactIds[0]).lean();
    expect(artifact.status).toBe('VERIFIED');

    // Zero scenes -> valid no_data outcome
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ features: [] }),
    });

    const noDataRes = await provider.collect({
      farm,
      boundary,
      runId: 'run-s2-2',
      requestId: 'req-s2-2',
    });
    expect(noDataRes.status).toBe('no_data');
  });

  it('2. Sentinel2Provider handles auth failure (permanent) and 429 rate-limit (retryable)', async () => {
    const { farm, boundary } = await createConfirmedFarm();

    const authFailFetch = jest.fn().mockResolvedValueOnce({
      ok: false,
      status: 401,
    });

    const p1 = new Sentinel2Provider({
      cdseConfig: { clientId: 'bad', clientSecret: 'bad', tokenUrl: 'https://cdse.test/token' },
      fetchImpl: authFailFetch,
    });

    await expect(
      p1.collect({ farm, boundary, runId: 'r1', requestId: 'req1' })
    ).rejects.toMatchObject({ code: 'PROVIDER_AUTH_FAILED', retryable: false });

    clearCdseTokenCache();
    const rateLimitFetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'tok', expires_in: 3600 }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: new Map([['retry-after', '15']]),
      });

    const p2 = new Sentinel2Provider({
      cdseConfig: {
        clientId: 'cid',
        clientSecret: 'sec',
        tokenUrl: 'https://cdse.test/token',
        stacSearchUrl: 'https://cdse.test/stac',
        maxCloudCoverPercent: 30,
        lookbackDays: 30,
      },
      fetchImpl: rateLimitFetch,
    });

    await expect(
      p2.collect({ farm, boundary, runId: 'r2', requestId: 'req2' })
    ).rejects.toMatchObject({
      code: 'PROVIDER_RATE_LIMITED',
      retryable: true,
      retryAfterMs: 15000,
    });
  });

  it('3. AgroMonitoringProvider creates/reuses polygon mapping, normalizes soil data, and rejects unsupported sizes', async () => {
    const { farm, boundary } = await createConfirmedFarm({ areaSqMeters: 50000 }); // 5 ha

    const mockFetch = jest
      .fn()
      // Create polygon
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({ id: 'agro-poly-999' }),
      })
      // Fetch soil
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ dt: 1765411200, t0: 298.5, t10: 295.1, moisture: 0.24 }),
      })
      // Second run soil fetch (polygon reused, no POST /polygons)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ dt: 1765414800, t0: 299.0, t10: 295.4, moisture: 0.23 }),
      });

    const agro = new AgroMonitoringProvider({
      config: {
        apiKey: 'agro-key',
        accountId: 'acc-1',
        baseUrl: 'https://agro.test/agro/1.0',
        minAreaHa: 1,
        maxAreaHa: 3000,
      },
      fetchImpl: mockFetch,
    });

    const r1 = await agro.collect({ farm, boundary });
    expect(r1.status).toBe('completed');
    expect(mockFetch).toHaveBeenCalledTimes(2);

    const mapping = await ProviderPolygonMapping.findOne({ boundaryId: boundary._id }).lean();
    expect(mapping.externalPolygonId).toBe('agro-poly-999');

    const obs = await FarmObservation.findById(r1.observationIds[0]).lean();
    expect(obs.data.methodology).toBe('provider_modeled');
    expect(obs.data.soilMoistureM3M3).toBe(0.24);
    expect(obs.metadata.rawResponse.dt).toBe(1765411200);

    // Second run reuses existing mapping
    const r2 = await agro.collect({ farm, boundary });
    expect(r2.status).toBe('completed');
    expect(mockFetch).toHaveBeenCalledTimes(3);

    // Undersized farm (< 1 ha) rejected without modifying boundary
    const small = await createConfirmedFarm({ areaSqMeters: 2000 }); // 0.2 ha
    await expect(agro.collect({ farm: small.farm, boundary: small.boundary })).rejects.toMatchObject({
      code: 'UNSUPPORTED_AREA_SIZE',
      retryable: false,
    });
  });

  it('4. CopernicusDemProvider collects DEM raster and reuses existing verified DEM artifact', async () => {
    const { farm, boundary } = await createConfirmedFarm();

    const mockFetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ access_token: 'cdse-dem-tok', expires_in: 3600 }),
    });
    const mockStorageClient = {
      fetchAndUploadRaster: jest.fn(async ({ objectKey }) => ({
        data: {
          objectKey,
          contentType: 'image/tiff',
          sizeBytes: 54321,
          checksumSha256: 'b'.repeat(64),
        },
      })),
    };

    const dem = new CopernicusDemProvider({
      cdseConfig: {
        clientId: 'cid',
        clientSecret: 'sec',
        tokenUrl: 'https://cdse.test/token',
        processUrl: 'https://cdse.test/process',
        demInstance: 'COPERNICUS_30',
      },
      fetchImpl: mockFetch,
      storageClient: mockStorageClient,
    });

    const first = await dem.collect({ farm, boundary, runId: 'r-dem-1', requestId: 'req-d1' });
    expect(first.status).toBe('completed');
    expect(mockStorageClient.fetchAndUploadRaster).toHaveBeenCalledTimes(1);

    // Second call reuses existing VERIFIED DEM artifact
    const second = await dem.collect({ farm, boundary, runId: 'r-dem-2', requestId: 'req-d2' });
    expect(second.status).toBe('reused');
    expect(mockStorageClient.fetchAndUploadRaster).toHaveBeenCalledTimes(1);
  });

  it('5. Orchestrator preserves partial success, prevents duplicate observations, and handles retries/boundaries', async () => {
    const { farm, boundary } = await createConfirmedFarm();

    const partialProviders = {
      sentinel2: {
        collect: jest.fn(async () => ({
          status: 'no_data',
          message: 'Cloudy',
          observationIds: [],
          artifactIds: [],
        })),
      },
      agroMonitoring: {
        collect: jest.fn(async () => {
          throw new ProviderError({
            provider: 'agromonitoring',
            code: 'PROVIDER_TIMEOUT',
            message: 'Timeout',
            retryable: true,
          });
        }),
      },
      copernicusDem: {
        collect: jest.fn(async () => ({
          status: 'reused',
          message: 'Reused DEM',
          observationIds: [],
          artifactIds: [],
        })),
      },
    };

    const partialRun = await runInformationGathering(
      {
        farmId: String(farm._id),
        boundaryId: String(boundary._id),
        triggeredBy: 'user:1',
        requestId: 'req-orch-1',
      },
      { providers: partialProviders }
    );
    expect(partialRun.status).toBe('PARTIAL_SUCCESS');
    expect(partialRun.providerOutcomes.agroMonitoring.status).toBe('failed');
    expect(partialRun.providerOutcomes.copernicusDem.status).toBe('reused');

    // All transient failures -> RETRYING + TransientJobError
    const transientProviders = {
      sentinel2: {
        collect: jest.fn(async () => {
          throw new ProviderError({ provider: 's2', code: 'TIMEOUT', message: 't', retryable: true });
        }),
      },
      agroMonitoring: {
        collect: jest.fn(async () => {
          throw new ProviderError({ provider: 'agro', code: 'TIMEOUT', message: 't', retryable: true });
        }),
      },
      copernicusDem: {
        collect: jest.fn(async () => {
          throw new ProviderError({ provider: 'dem', code: 'TIMEOUT', message: 't', retryable: true });
        }),
      },
    };

    await expect(
      runInformationGathering(
        {
          farmId: String(farm._id),
          boundaryId: String(boundary._id),
          triggeredBy: 'user:1',
          requestId: 'req-orch-retry',
        },
        { attemptsMade: 0, maxAttempts: 4, providers: transientProviders }
      )
    ).rejects.toThrow(TransientJobError);

    const retryDoc = await InformationGatheringRun.findOne({ requestId: 'req-orch-retry' }).lean();
    expect(retryDoc.status).toBe('RETRYING');

    // Draft / non-current boundary rejected with PermanentJobError
    const draft = await createConfirmedFarm({ status: 'draft' });
    await expect(
      runInformationGathering({
        farmId: String(draft.farm._id),
        boundaryId: String(draft.boundary._id),
        triggeredBy: 'user:1',
        requestId: 'req-draft-reject',
      })
    ).rejects.toThrow(PermanentJobError);
  });
});

// Optional Live Provider Integration Test (gated on LIVE_PROVIDER_TEST=true)
const describeLive = process.env.LIVE_PROVIDER_TEST === 'true' ? describe : describe.skip;

describeLive('Phase 4 — Live External Provider Integration', () => {
  it('Collects live data from configured providers for a confirmed boundary', async () => {
    const { farm, boundary } = await createConfirmedFarm({ areaSqMeters: 50000 });
    const run = await runInformationGathering({
      farmId: String(farm._id),
      boundaryId: String(boundary._id),
      triggeredBy: 'live-test',
      requestId: `live-${Date.now()}`,
    });
    expect(['COMPLETED', 'PARTIAL_SUCCESS']).toContain(run.status);
  });
});

describe('Phase 4.1 — Provider Corrections, DEM Fallback, Deduplication & Retry Reuse', () => {
  beforeEach(() => {
    clearCdseTokenCache();
  });

  it('6. Uses official CDSE Process API URL (https://sh.dataspace.copernicus.eu/process/v1) and POST method', async () => {
    expect(env.providers.cdse.processUrl).toBe('https://sh.dataspace.copernicus.eu/process/v1');

    const { farm, boundary } = await createConfirmedFarm();
    const mockFetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'tok-url-check', expires_in: 3600 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          features: [{ id: 'S2_SCENE_URL', properties: { datetime: '2026-12-01T00:00:00Z', 'eo:cloud_cover': 5 } }],
        }),
      });

    const mockStorage = {
      fetchAndUploadRaster: jest.fn(async (payload) => ({
        data: { objectKey: payload.objectKey, contentType: 'image/tiff', sizeBytes: 100, checksumSha256: 'a'.repeat(64) },
      })),
    };

    const s2 = new Sentinel2Provider({
      cdseConfig: { ...env.providers.cdse, clientId: 'cid', clientSecret: 'sec' },
      fetchImpl: mockFetch,
      storageClient: mockStorage,
    });

    await s2.collect({ farm, boundary, runId: 'run-url', requestId: 'req-url' });
    expect(mockStorage.fetchAndUploadRaster).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://sh.dataspace.copernicus.eu/process/v1',
        method: 'POST',
      }),
      'req-url'
    );
  });

  it('7. Falls back from COPERNICUS_30 to COPERNICUS_90 on 403 and verifies strict DEM cache identity', async () => {
    const { farm, boundary } = await createConfirmedFarm();

    const mockFetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ access_token: 'tok-dem-fb', expires_in: 3600 }),
    });

    const mockStorage = {
      fetchAndUploadRaster: jest.fn(async (payload) => {
        const demInstance = payload.jsonBody.input.data[0].dataFilter.demInstance;
        if (demInstance === 'COPERNICUS_30') {
          throw new ApiError(403, 'Unauthorized for COPERNICUS_30', 'PROVIDER_UNAUTHORIZED');
        }
        return {
          data: { objectKey: payload.objectKey, contentType: 'image/tiff', sizeBytes: 2048, checksumSha256: 'c'.repeat(64) },
        };
      }),
    };

    const dem = new CopernicusDemProvider({
      cdseConfig: { ...env.providers.cdse, clientId: 'cid', clientSecret: 'sec', demInstance: 'COPERNICUS_30' },
      fetchImpl: mockFetch,
      storageClient: mockStorage,
    });

    const res = await dem.collect({ farm, boundary, runId: 'r-fb', requestId: 'req-fb' });
    expect(res.status).toBe('completed');
    expect(mockStorage.fetchAndUploadRaster).toHaveBeenCalledTimes(2);

    const obs = await FarmObservation.findById(res.observationIds[0]).lean();
    expect(obs.data.datasetVersion).toBe('COPERNICUS_90');
    expect(obs.data.resolutionMeters).toBe(90);

    // Reuses COPERNICUS_90 for same boundary v1
    const reused = await dem.collect({ farm, boundary, runId: 'r-fb-2', requestId: 'req-fb-2' });
    expect(reused.status).toBe('reused');
    expect(mockStorage.fetchAndUploadRaster).toHaveBeenCalledTimes(2);

    // Changing boundary version must NOT reuse v1 DEM artifact
    const v2Boundary = { ...boundary, version: 2 };
    await expect(
      dem._findReusableDem({ farm, boundary: v2Boundary, datasetVersion: 'COPERNICUS_90', resolutionMeters: 90 })
    ).resolves.toBeNull();
  });

  it('8. Observation deduplication prevents duplicates on retry without colliding across providers, timestamps, or boundary versions', async () => {
    const farmId = new mongoose.Types.ObjectId();
    const b1 = new mongoose.Types.ObjectId();
    const b2 = new mongoose.Types.ObjectId();
    const ts1 = new Date('2026-12-01T00:00:00Z');
    const ts2 = new Date('2026-12-02T00:00:00Z');

    // Same observation retried
    const first = await appendObservationIdempotently({
      farmId,
      boundaryId: b1,
      boundaryVersion: 1,
      deduplicationKey: `agromonitoring:${b1}:poly1:100`,
      source: 'agromonitoring',
      observationType: 'soil_conditions',
      observedAt: ts1,
      data: { moisture: 0.2 },
    });
    const retry = await appendObservationIdempotently({
      farmId,
      boundaryId: b1,
      boundaryVersion: 1,
      deduplicationKey: `agromonitoring:${b1}:poly1:100`,
      source: 'agromonitoring',
      observationType: 'soil_conditions',
      observedAt: ts1,
      data: { moisture: 0.2 },
    });
    expect(first.created).toBe(true);
    expect(retry.created).toBe(false);

    // Same timestamp from different provider
    const diffProvider = await appendObservationIdempotently({
      farmId,
      boundaryId: b1,
      boundaryVersion: 1,
      deduplicationKey: `sentinel-2:${b1}:scene1`,
      source: 'sentinel-2',
      observationType: 'sentinel2_l2a_bands',
      observedAt: ts1,
      data: { sceneId: 'scene1' },
    });
    expect(diffProvider.created).toBe(true);

    // Different boundary version
    const diffBoundary = await appendObservationIdempotently({
      farmId,
      boundaryId: b2,
      boundaryVersion: 2,
      deduplicationKey: `agromonitoring:${b2}:poly2:100`,
      source: 'agromonitoring',
      observationType: 'soil_conditions',
      observedAt: ts1,
      data: { moisture: 0.25 },
    });
    expect(diffBoundary.created).toBe(true);

    // Second legitimate observation from same provider
    const secondObs = await appendObservationIdempotently({
      farmId,
      boundaryId: b1,
      boundaryVersion: 1,
      deduplicationKey: `agromonitoring:${b1}:poly1:200`,
      source: 'agromonitoring',
      observationType: 'soil_conditions',
      observedAt: ts2,
      data: { moisture: 0.22 },
    });
    expect(secondObs.created).toBe(true);
  });

  it('9. Retrying a run reuses already-succeeded providers and only re-runs failed providers', async () => {
    const { farm, boundary } = await createConfirmedFarm();

    const s2Collect = jest.fn(async () => ({
      status: 'completed',
      message: 'S2 ok',
      observationIds: [],
      artifactIds: [],
    }));
    const agroCollect = jest
      .fn()
      .mockRejectedValueOnce(
        new ProviderError({ provider: 'agro', code: 'TIMEOUT', message: 't', retryable: true })
      )
      .mockResolvedValueOnce({
        status: 'completed',
        message: 'Agro ok on retry',
        observationIds: [],
        artifactIds: [],
      });
    const demCollect = jest.fn(async () => ({
      status: 'reused',
      message: 'DEM ok',
      observationIds: [],
      artifactIds: [],
    }));

    const providers = {
      sentinel2: { collect: s2Collect },
      agroMonitoring: { collect: agroCollect },
      copernicusDem: { collect: demCollect },
    };

    const firstAttempt = await runInformationGathering(
      { farmId: String(farm._id), boundaryId: String(boundary._id), triggeredBy: 'u1', requestId: 'req-reuse-1' },
      { providers }
    );
    expect(firstAttempt.status).toBe('PARTIAL_SUCCESS');

    const secondAttempt = await runInformationGathering(
      { farmId: String(farm._id), boundaryId: String(boundary._id), triggeredBy: 'u1', requestId: 'req-reuse-1' },
      { providers }
    );
    expect(secondAttempt.status).toBe('COMPLETED');
    // S2 and DEM were already completed/reused on attempt 1, so they were NOT called again
    expect(s2Collect).toHaveBeenCalledTimes(1);
    expect(demCollect).toHaveBeenCalledTimes(1);
    expect(agroCollect).toHaveBeenCalledTimes(2);
  });
});
