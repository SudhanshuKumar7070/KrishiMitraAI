import { Queue } from 'bullmq';
import { getQueueRedisConnection } from '../config/redis.js';
import { QUEUE_NAMES, JOB_NAMES } from './queueNames.js';
import { validateInformationGatheringPayload } from './contracts/informationGathering.contract.js';
import logger from '../utils/logger.js';

export const DEFAULT_JOB_OPTIONS = {
  attempts: 4,
  backoff: {
    type: 'exponential',
    delay: 1000,
  },
  removeOnComplete: {
    age: 24 * 3600,
    count: 1000,
  },
  removeOnFail: {
    age: 7 * 24 * 3600,
    count: 5000,
  },
};

const queues = new Map();

export function buildInformationGatheringJobId({ farmId, boundaryId, requestId }) {
  return `ig_${farmId}_${boundaryId}_${requestId}`;
}

export function getQueue(name, { connection, defaultJobOptions } = {}) {
  if (queues.has(name)) {
    return queues.get(name);
  }

  const queue = new Queue(name, {
    connection: connection || getQueueRedisConnection(),
    defaultJobOptions: defaultJobOptions || DEFAULT_JOB_OPTIONS,
  });

  queue.on('error', (err) => {
    logger.error(
      { queueName: name, err: { message: err.message, code: err.code } },
      'BullMQ queue error'
    );
  });

  queues.set(name, queue);
  return queue;
}

export function getInformationGatheringQueue(options) {
  return getQueue(QUEUE_NAMES.INFORMATION_GATHERING, options);
}

/**
 * Validates the job payload and enqueues an Information Gathering job.
 * Uses a deterministic jobId for queue-level duplicate submission prevention.
 */
export async function enqueueInformationGatheringJob(payload, options = {}) {
  const validated = validateInformationGatheringPayload(payload);
  const queue = getInformationGatheringQueue(options.queueOptions);
  const jobId = options.jobId || buildInformationGatheringJobId(validated);

  const job = await queue.add(JOB_NAMES.COLLECT_FARM_BASELINE, validated, {
    jobId,
    ...(options.jobOptions || {}),
  });

  logger.info(
    {
      queueName: QUEUE_NAMES.INFORMATION_GATHERING,
      jobName: JOB_NAMES.COLLECT_FARM_BASELINE,
      jobId: job.id,
      contractVersion: validated.contractVersion,
    },
    'Enqueued information-gathering job'
  );

  return job;
}

export async function closeAllQueues() {
  const entries = Array.from(queues.entries());
  await Promise.allSettled(
    entries.map(async ([name, queue]) => {
      try {
        await queue.close();
        logger.info({ queueName: name }, 'BullMQ queue closed');
      } catch (err) {
        logger.error(
          { queueName: name, err: { message: err.message } },
          'Error closing BullMQ queue'
        );
      }
    })
  );
  queues.clear();
}
