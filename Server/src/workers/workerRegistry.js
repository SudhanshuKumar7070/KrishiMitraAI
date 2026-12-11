import { Worker } from 'bullmq';
import { createWorkerRedisConnection } from '../config/redis.js';
import { QUEUE_NAMES } from '../queues/queueNames.js';
import { processInformationGatheringJob } from './processors/informationGathering.processor.js';
import { processIntelligenceJob } from './processors/intelligence.processor.js';
import logger from '../utils/logger.js';

const activeWorkers = new Map();

function attachWorkerListeners(worker, queueName) {
  worker.on('active', (job) => {
    logger.info({ jobId: job.id, queueName, jobName: job.name }, 'Worker job active');
  });

  worker.on('completed', (job) => {
    logger.info({ jobId: job.id, queueName, jobName: job.name }, 'Worker job completed');
  });

  worker.on('failed', (job, err) => {
    logger.warn(
      {
        jobId: job?.id,
        queueName,
        jobName: job?.name,
        attemptsMade: job?.attemptsMade,
        failureReason: err?.message,
      },
      'Worker job failed'
    );
  });

  worker.on('stalled', (jobId) => {
    logger.warn({ jobId, queueName }, 'Worker job stalled');
  });

  worker.on('error', (err) => {
    logger.error(
      { queueName, err: { message: err.message, code: err.code } },
      'BullMQ worker error'
    );
  });
}

/**
 * Registers and starts all BullMQ workers explicitly.
 * Calling this when workers are already running is a no-op to prevent duplicate instances.
 */
export function startWorkers({
  connectionFactory = createWorkerRedisConnection,
  concurrency = 2,
  processors = {
    [QUEUE_NAMES.INFORMATION_GATHERING]: processInformationGatheringJob,
    [QUEUE_NAMES.INTELLIGENCE_PROCESSING]: processIntelligenceJob,
  },
} = {}) {
  if (activeWorkers.size > 0) {
    logger.warn('Workers already started; skipping duplicate registration');
    return Array.from(activeWorkers.values());
  }

  for (const [queueName, processor] of Object.entries(processors)) {
    const worker = new Worker(queueName, processor, {
      connection: connectionFactory(),
      concurrency,
    });

    attachWorkerListeners(worker, queueName);
    activeWorkers.set(queueName, worker);
    logger.info({ queueName, concurrency }, 'BullMQ worker registered');
  }

  return Array.from(activeWorkers.values());
}

/**
 * Stops all active workers cleanly, waiting for in-flight jobs to finish.
 */
export async function stopWorkers() {
  const entries = Array.from(activeWorkers.entries());
  await Promise.allSettled(
    entries.map(async ([queueName, worker]) => {
      try {
        await worker.close();
        logger.info({ queueName }, 'BullMQ worker closed');
      } catch (err) {
        logger.error(
          { queueName, err: { message: err.message } },
          'Error closing BullMQ worker'
        );
      }
    })
  );
  activeWorkers.clear();
}

export function getActiveWorkerCount() {
  return activeWorkers.size;
}
