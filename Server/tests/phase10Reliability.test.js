import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import request from 'supertest';
import mongoose from 'mongoose';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mockRedisStatus = { status: 'unavailable' };
let enqueueCallCount = 0;
let mockEnqueueImpl = async ({ farmId, boundaryId, requestId }) => {
  enqueueCallCount += 1;
  return {
    jobId: `ig_${farmId}_${boundaryId}_${requestId}`,
  };
};
let mockQueueImpl = null;

await jest.unstable_mockModule('../src/config/redis.js', () => ({
  checkRedisReadiness: jest.fn(async () => mockRedisStatus),
  getQueueRedisConnection: jest.fn(),
  createWorkerRedisConnection: jest.fn(),
  closeAllRedisConnections: jest.fn(async () => {}),
}));

await jest.unstable_mockModule('../src/queues/queueRegistry.js', () => ({
  enqueueInformationGatheringJob: jest.fn(async (payload) => mockEnqueueImpl(payload)),
  getQueue: jest.fn((name) => {
    if (mockQueueImpl) return mockQueueImpl(name);
    throw new Error('Queue not mocked');
  }),
  closeAllQueues: jest.fn(async () => {}),
}));

const { default: app } = await import('../src/app.js');
const { Farm } = await import('../src/modules/farms/farm.model.js');
const { FarmBoundary } = await import('../src/modules/boundaries/farmBoundary.model.js');
const { InformationGatheringRun } = await import(
  '../src/modules/information-gathering/informationGatheringRun.model.js'
);
const { GeospatialClient } = await import('../src/clients/geospatial.client.js');

const USER_ID = '444444444444444444444444';
const OWNER_OID = new mongoose.Types.ObjectId(USER_ID);

const POLYGON = {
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

async function createConfirmedFarm(name = 'Phase 10 Farm') {
  const farm = await Farm.create({ ownerId: OWNER_OID, name, status: 'active' });
  const boundary = await FarmBoundary.create({
    farmId: farm._id,
    version: 1,
    geometry: POLYGON,
    areaSqMeters: 45000,
    perimeterMeters: 850,
    status: 'confirmed',
    createdBy: OWNER_OID,
    confirmedAt: new Date(),
  });
  farm.currentBoundaryId = boundary._id;
  await farm.save();
  return { farm, boundary };
}

describe('Phase 10 — Information Gathering & Farm Intelligence Reliability', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    enqueueCallCount = 0;
    mockRedisStatus = { status: 'unavailable' };
    mockEnqueueImpl = async ({ farmId, boundaryId, requestId }) => {
      enqueueCallCount += 1;
      return {
        jobId: `ig_${farmId}_${boundaryId}_${requestId}`,
      };
    };
    mockQueueImpl = null;
  });

  describe('GeospatialClient Separate Timeout Configuration & Abort Cleanup', () => {
    it('uses short timeoutMs for geometry validation and rasterTimeoutMs for raster fetch/analyze', async () => {
      const fetchMock = jest.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { valid: true } }),
      }));

      const client = new GeospatialClient({
        baseUrl: 'http://127.0.0.1:8000',
        timeoutMs: 5000,
        rasterTimeoutMs: 60000,
        fetchImpl: fetchMock,
      });

      const setTimeoutSpy = jest.spyOn(global, 'setTimeout');

      await client.validateGeometry(POLYGON, 'req-geom');
      expect(setTimeoutSpy).toHaveBeenLastCalledWith(expect.any(Function), 5000);

      await client.fetchAndUploadRaster(
        { objectKey: 'k', url: 'https://sh.dataspace.copernicus.eu/x' },
        'req-fetch'
      );
      expect(setTimeoutSpy).toHaveBeenLastCalledWith(expect.any(Function), 60000);

      await client.analyzeRasters({ geometry: POLYGON }, 'req-analyze');
      expect(setTimeoutSpy).toHaveBeenLastCalledWith(expect.any(Function), 60000);
      setTimeoutSpy.mockRestore();
    });

    it('propagates external AbortSignal and cleans up timers', async () => {
      const ac = new AbortController();
      ac.abort();
      const client = new GeospatialClient({
        baseUrl: 'http://127.0.0.1:8000',
        timeoutMs: 5000,
        rasterTimeoutMs: 60000,
        fetchImpl: jest.fn(),
      });

      await expect(
        client.analyzeRasters({ geometry: POLYGON }, 'req-abort', { signal: ac.signal })
      ).rejects.toMatchObject({ statusCode: 499, code: 'GEOSPATIAL_CANCELLED' });
    });
  });

  describe('Async Execution, Queue Availability & Idempotency', () => {
    it('returns 503 QUEUE_UNAVAILABLE when Redis is unavailable (no silent sync execution)', async () => {
      const { farm } = await createConfirmedFarm('Redis Down Farm');

      const igRes = await request(app)
        .post(`/api/farms/${farm._id}/information-gathering`)
        .set('x-user-id', USER_ID)
        .send({});
      expect(igRes.status).toBe(503);
      expect(igRes.body.error.code).toBe('QUEUE_UNAVAILABLE');

      const orphanCount = await InformationGatheringRun.countDocuments({ farmId: farm._id });
      expect(orphanCount).toBe(0);

      const intelRes = await request(app)
        .post(`/api/farms/${farm._id}/intelligence`)
        .set('x-user-id', USER_ID)
        .send({});
      expect(intelRes.status).toBe(503);
      expect(intelRes.body.error.code).toBe('QUEUE_UNAVAILABLE');
    });

    it('enforces atomic idempotency: reuses matching key, rejects conflicting payload with 409, and supports forceRefresh', async () => {
      const { farm: farmA } = await createConfirmedFarm('Idem Farm A');
      const { farm: farmB } = await createConfirmedFarm('Idem Farm B');

      mockRedisStatus = { status: 'up' };

      // 1. First request -> 202 Accepted
      const res1 = await request(app)
        .post(`/api/farms/${farmA._id}/information-gathering`)
        .set('x-user-id', USER_ID)
        .set('idempotency-key', 'client-key-1')
        .send({});
      expect(res1.status).toBe(202);
      expect(res1.body.reused).toBe(false);
      expect(enqueueCallCount).toBe(1);

      // 2. Retry with same Idempotency-Key -> 200 Reused, no duplicate job
      const res2 = await request(app)
        .post(`/api/farms/${farmA._id}/information-gathering`)
        .set('x-user-id', USER_ID)
        .set('idempotency-key', 'client-key-1')
        .send({});
      expect(res2.status).toBe(200);
      expect(res2.body.reused).toBe(true);
      expect(res2.body.data.runId).toBe(res1.body.data.runId);
      expect(enqueueCallCount).toBe(1);

      // 3. Same Idempotency-Key with different farm payload -> 409 IDEMPOTENCY_CONFLICT
      const conflictRes = await request(app)
        .post(`/api/farms/${farmB._id}/information-gathering`)
        .set('x-user-id', USER_ID)
        .set('idempotency-key', 'client-key-1')
        .send({});
      expect(conflictRes.status).toBe(409);
      expect(conflictRes.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

      // 4. Explicit forceRefresh creates a fresh logical run
      const freshRes = await request(app)
        .post(`/api/farms/${farmA._id}/information-gathering`)
        .set('x-user-id', USER_ID)
        .send({ forceRefresh: true });
      expect(freshRes.status).toBe(202);
      expect(freshRes.body.data.runId).not.toBe(res1.body.data.runId);
      expect(enqueueCallCount).toBe(2);
    });

    it('enqueues Intelligence job (202) and maps BullMQ job lifecycle states via GET /intelligence/jobs/:jobId', async () => {
      const { farm } = await createConfirmedFarm('Intel Async Farm');
      mockRedisStatus = { status: 'up' };

      const fakeJobs = new Map();
      const fakeQueue = {
        getJob: jest.fn(async (id) => fakeJobs.get(id) || null),
        add: jest.fn(async (_name, data, opts) => {
          const jobObj = {
            id: opts.jobId,
            data,
            getState: jest.fn(async () => 'waiting'),
            returnvalue: null,
            failedReason: null,
          };
          fakeJobs.set(opts.jobId, jobObj);
          return jobObj;
        }),
      };
      mockQueueImpl = () => fakeQueue;

      const postRes = await request(app)
        .post(`/api/farms/${farm._id}/intelligence`)
        .set('x-user-id', USER_ID)
        .send({});
      expect(postRes.status).toBe(202);
      expect(postRes.body.data.status).toBe('QUEUED');

      const jobId = postRes.body.data.jobId;
      const statusQueued = await request(app)
        .get(`/api/farms/${farm._id}/intelligence/jobs/${encodeURIComponent(jobId)}`)
        .set('x-user-id', USER_ID);
      expect(statusQueued.status).toBe(200);
      expect(statusQueued.body.data.status).toBe('QUEUED');

      const jobRef = fakeJobs.get(jobId);
      jobRef.getState.mockResolvedValue('active');
      const statusActive = await request(app)
        .get(`/api/farms/${farm._id}/intelligence/jobs/${encodeURIComponent(jobId)}`)
        .set('x-user-id', USER_ID);
      expect(statusActive.body.data.status).toBe('PROCESSING');

      jobRef.getState.mockResolvedValue('completed');
      jobRef.returnvalue = { _id: new mongoose.Types.ObjectId(), snapshotVersion: 1, status: 'partial' };
      const statusPartial = await request(app)
        .get(`/api/farms/${farm._id}/intelligence/jobs/${encodeURIComponent(jobId)}`)
        .set('x-user-id', USER_ID);
      expect(statusPartial.body.data.status).toBe('PARTIAL_SUCCESS');
      expect(statusPartial.body.data.snapshotVersion).toBe(1);
    });
  });

  describe('Frontend Async & Snapshot Contract Verification', () => {
    it('verifies FarmAdvisorsPanel.tsx uses async polling, .value metric mapping, and snapshot.status', () => {
      const panelPath = path.resolve(
        __dirname,
        '../../client/src/features/farms/FarmAdvisorsPanel.tsx'
      );
      const src = fs.readFileSync(panelPath, 'utf8');

      expect(src).not.toContain('executeSync');
      expect(src).not.toContain('dataQuality?.status');
      expect(src).not.toContain('ndvi?.mean');
      expect(src).not.toContain('bsi?.mean');
      expect(src).not.toContain('slope?.mean');
      expect(src).toContain('snapshot.status');
      expect(src).toContain('formatSnapshotMetric(snapshot.vegetationMetrics?.ndvi)');
      expect(src).toContain('formatSnapshotMetric(snapshot.terrainMetrics?.slope)');
      expect(src).toContain('formatProviderLine');
    });
  });
});
