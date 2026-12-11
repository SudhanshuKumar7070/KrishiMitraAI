import { validateInformationGatheringPayload } from '../../queues/contracts/informationGathering.contract.js';
import { QUEUE_NAMES } from '../../queues/queueNames.js';
import { runInformationGathering } from '../../modules/information-gathering/informationGathering.service.js';
import { Farm } from '../../modules/farms/farm.model.js';
import { generateIntelligenceSnapshot } from '../../modules/intelligence/intelligence.service.js';
import logger from '../../utils/logger.js';

/**
 * BullMQ processor for Information Gathering jobs.
 * Validates the job payload, delegates orchestration to `runInformationGathering`,
 * and chains Farm Intelligence snapshot generation on COMPLETED or PARTIAL_SUCCESS.
 */
export async function processInformationGatheringJob(
  job,
  { runner = runInformationGathering, intelligenceGenerator = generateIntelligenceSnapshot } = {}
) {
  const startTime = Date.now();
  const queueName = job.queueName || QUEUE_NAMES.INFORMATION_GATHERING;

  logger.info(
    {
      jobId: job.id,
      queueName,
      jobName: job.name,
      attemptsMade: job.attemptsMade,
    },
    'Job processing started'
  );

  try {
    const validated = validateInformationGatheringPayload(job.data);
    const maxAttempts = job.opts?.attempts || 4;

    const runResult = await runner(validated, {
      attemptsMade: job.attemptsMade || 0,
      maxAttempts,
    });

    if (
      intelligenceGenerator &&
      (runResult.status === 'COMPLETED' || runResult.status === 'PARTIAL_SUCCESS')
    ) {
      try {
        const farm = await Farm.findById(validated.farmId).select('ownerId').lean();
        if (farm?.ownerId) {
          await intelligenceGenerator({
            farmId: validated.farmId,
            ownerId: String(farm.ownerId),
          });
        }
      } catch (intelErr) {
        logger.warn(
          {
            jobId: job.id,
            farmId: validated.farmId,
            error: intelErr.message,
          },
          'Post-collection intelligence snapshot generation deferred'
        );
      }
    }

    const durationMs = Date.now() - startTime;
    logger.info(
      {
        jobId: job.id,
        queueName,
        jobName: job.name,
        runId: runResult._id,
        status: runResult.status,
        durationMs,
      },
      'Job processing completed'
    );

    return runResult;
  } catch (err) {
    const durationMs = Date.now() - startTime;
    logger.error(
      {
        jobId: job.id,
        queueName,
        jobName: job.name,
        durationMs,
        attemptsMade: job.attemptsMade,
        failureReason: err.message,
        errorCode: err.code || 'PROCESSOR_ERROR',
      },
      'Job processing failed'
    );
    throw err;
  }
}
