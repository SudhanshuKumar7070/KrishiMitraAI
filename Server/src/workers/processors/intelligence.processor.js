import { generateIntelligenceSnapshot } from '../../modules/intelligence/intelligence.service.js';
import { QUEUE_NAMES } from '../../queues/queueNames.js';
import logger from '../../utils/logger.js';

export async function processIntelligenceJob(job) {
  const startTime = Date.now();
  const queueName = job.queueName || QUEUE_NAMES.INTELLIGENCE_PROCESSING;

  logger.info(
    { jobId: job.id, queueName, jobName: job.name },
    'Intelligence processing started'
  );

  try {
    const snapshot = await generateIntelligenceSnapshot({
      farmId: job.data.farmId,
      boundaryId: job.data.boundaryId,
      requestId: job.data.requestId,
    });

    logger.info(
      {
        jobId: job.id,
        queueName,
        snapshotId: snapshot._id,
        snapshotVersion: snapshot.snapshotVersion,
        durationMs: Date.now() - startTime,
      },
      'Intelligence processing completed'
    );

    return snapshot;
  } catch (err) {
    logger.error(
      {
        jobId: job.id,
        queueName,
        failureReason: err.message,
        durationMs: Date.now() - startTime,
      },
      'Intelligence processing failed'
    );
    throw err;
  }
}
