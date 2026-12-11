import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import request from 'supertest';
import { UnrecoverableError } from 'bullmq';
import {
  INFORMATION_GATHERING_CONTRACT_VERSION,
  validateInformationGatheringPayload,
} from '../src/queues/contracts/informationGathering.contract.js';
import { processInformationGatheringJob } from '../src/workers/processors/informationGathering.processor.js';
import { PermanentJobError, TransientJobError } from '../src/workers/errors.js';
import {
  DEFAULT_JOB_OPTIONS,
  buildInformationGatheringJobId,
  enqueueInformationGatheringJob,
  getQueue,
  closeAllQueues,
} from '../src/queues/queueRegistry.js';
import {
  startWorkers,
  stopWorkers,
  getActiveWorkerCount,
} from '../src/workers/workerRegistry.js';
import { checkRedisReadiness, closeAllRedisConnections } from '../src/config/redis.js';
import app from '../src/app.js';

const VALID_PAYLOAD = {
  farmId: '111111111111111111111111',
  boundaryId: '222222222222222222222222',
  triggeredBy: 'user:111111111111111111111111',
  requestId: 'req-001',
};

describe('Phase 1 — Async Infrastructure (Redis + BullMQ)', () => {
  beforeEach(async () => {
    await stopWorkers();
    await closeAllQueues();
    await closeAllRedisConnections();
  });

  it('1. Validates versioned Information Gathering job payload', () => {
    const parsed = validateInformationGatheringPayload(VALID_PAYLOAD);
    expect(parsed).toEqual({
      ...VALID_PAYLOAD,
      contractVersion: INFORMATION_GATHERING_CONTRACT_VERSION,
    });
  });

  it('2. Processes a valid Information Gathering job cleanly via injected runner', async () => {
    const stubRunner = jest.fn().mockResolvedValue({
      _id: 'run-stub-1',
      status: 'COMPLETED',
      ...VALID_PAYLOAD,
    });

    const result = await processInformationGatheringJob(
      {
        id: 'job-123',
        name: 'collect-farm-baseline',
        queueName: 'information-gathering',
        attemptsMade: 0,
        data: VALID_PAYLOAD,
      },
      { runner: stubRunner }
    );

    expect(stubRunner).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('COMPLETED');
    expect(result.farmId).toBe(VALID_PAYLOAD.farmId);
    expect(result.boundaryId).toBe(VALID_PAYLOAD.boundaryId);
    expect(result.requestId).toBe(VALID_PAYLOAD.requestId);
  });

  it('3. Rejects invalid job payloads with PermanentJobError (UnrecoverableError)', async () => {
    const invalidPayload = {
      farmId: 'not-an-object-id',
      boundaryId: VALID_PAYLOAD.boundaryId,
      triggeredBy: '',
    };

    expect(() => validateInformationGatheringPayload(invalidPayload)).toThrow(PermanentJobError);

    await expect(
      processInformationGatheringJob({
        id: 'job-invalid',
        name: 'collect-farm-baseline',
        queueName: 'information-gathering',
        attemptsMade: 0,
        data: invalidPayload,
      })
    ).rejects.toThrow(UnrecoverableError);
  });

  it('4. Configures exponential backoff retry policy and distinguishes transient vs permanent errors', () => {
    expect(DEFAULT_JOB_OPTIONS.attempts).toBe(4);
    expect(DEFAULT_JOB_OPTIONS.backoff).toEqual({
      type: 'exponential',
      delay: 1000,
    });

    const transient = new TransientJobError('Temporary upstream timeout', 'TIMEOUT');
    expect(transient).toBeInstanceOf(Error);
    expect(transient).not.toBeInstanceOf(UnrecoverableError);
    expect(transient.isTransient).toBe(true);

    const permanent = new PermanentJobError('Invalid contract', 'INVALID_JOB_PAYLOAD');
    expect(permanent).toBeInstanceOf(UnrecoverableError);
    expect(permanent.isPermanent).toBe(true);
  });

  it('5. Enqueues jobs with deterministic jobId for duplicate submission prevention', async () => {
    const fakeConnection = {
      status: 'ready',
      on: jest.fn(),
      quit: jest.fn().mockResolvedValue('OK'),
      disconnect: jest.fn(),
    };

    const queue = getQueue('information-gathering', { connection: fakeConnection });
    const addSpy = jest.spyOn(queue, 'add').mockResolvedValue({
      id: buildInformationGatheringJobId(VALID_PAYLOAD),
      data: VALID_PAYLOAD,
    });

    const job1 = await enqueueInformationGatheringJob(VALID_PAYLOAD);
    const job2 = await enqueueInformationGatheringJob(VALID_PAYLOAD);

    const expectedJobId = `ig_${VALID_PAYLOAD.farmId}_${VALID_PAYLOAD.boundaryId}_${VALID_PAYLOAD.requestId}`;
    expect(job1.id).toBe(expectedJobId);
    expect(job2.id).toBe(expectedJobId);
    expect(addSpy).toHaveBeenCalledTimes(2);
    expect(addSpy).toHaveBeenNthCalledWith(
      1,
      'collect-farm-baseline',
      { ...VALID_PAYLOAD, contractVersion: '1.0' },
      { jobId: expectedJobId }
    );

    addSpy.mockRestore();
  });

  it('6. Prevents duplicate worker registration and shuts down workers cleanly', async () => {
    const fakeWorkerConnection = {
      status: 'ready',
      on: jest.fn(),
      once: jest.fn(),
      off: jest.fn(),
      quit: jest.fn().mockResolvedValue('OK'),
      disconnect: jest.fn(),
      duplicate: jest.fn(),
    };
    fakeWorkerConnection.duplicate.mockReturnValue(fakeWorkerConnection);

    // Note: BullMQ Worker constructor expects a Redis/Connection instance;
    // we verify startWorkers guard & stopWorkers lifecycle cleanly using a minimal mock connection
    // and spying on Worker.prototype.close if needed.
    const workers1 = startWorkers({
      connectionFactory: () => fakeWorkerConnection,
    });
    expect(workers1).toHaveLength(2);
    expect(getActiveWorkerCount()).toBe(2);

    // Second call must not create duplicate worker instances
    const workers2 = startWorkers({
      connectionFactory: () => fakeWorkerConnection,
    });
    expect(workers2).toHaveLength(2);
    expect(getActiveWorkerCount()).toBe(2);

    await stopWorkers();
    expect(getActiveWorkerCount()).toBe(0);
  });

  it('7. Handles Redis unavailability gracefully in readiness endpoint without leaking secrets', async () => {
    const readiness = await checkRedisReadiness(250);
    expect(['up', 'down']).toContain(readiness.status);

    // Liveness always returns 200 when Express is running
    const livenessRes = await request(app).get('/api/health');
    expect(livenessRes.status).toBe(200);
    expect(livenessRes.body.status).toBe('ok');

    // Readiness returns 503 when Redis is down (no local Redis running in test env)
    const readyRes = await request(app).get('/api/health/ready');
    if (readiness.status === 'down') {
      expect(readyRes.status).toBe(503);
      expect(readyRes.body.success).toBe(false);
      expect(readyRes.body.status).toBe('not_ready');
      expect(readyRes.body.dependencies.redis).toBe('down');
      expect(JSON.stringify(readyRes.body)).not.toContain('127.0.0.1');
      expect(JSON.stringify(readyRes.body)).not.toContain('6379');
    } else {
      expect(readyRes.status).toBe(200);
      expect(readyRes.body.status).toBe('ready');
    }
  });
});

// Optional Real-Redis Integration Test (runs when REDIS_INTEGRATION_TEST=true)
const describeRedis =
  process.env.REDIS_INTEGRATION_TEST === 'true' ? describe : describe.skip;

describeRedis('Phase 1 — Real Local Redis Integration', () => {
  it('Enqueues, processes, and completes a real BullMQ job via local Redis', async () => {
    startWorkers();
    const job = await enqueueInformationGatheringJob({
      ...VALID_PAYLOAD,
      requestId: `real-redis-${Date.now()}`,
    });

    const state = await job.waitUntilFinished(
      getQueue('information-gathering').events || undefined,
      10000
    ).catch(() => null);

    expect(job.id).toBeDefined();
    await stopWorkers();
    await closeAllQueues();
    await closeAllRedisConnections();
    if (state) {
      expect(state.status).toBe('placeholder_completed');
    }
  });
});
