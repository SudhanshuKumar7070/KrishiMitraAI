import { UnrecoverableError } from 'bullmq';

/**
 * Permanent failure (e.g., invalid job payload or non-retryable domain violation).
 * Extending BullMQ's UnrecoverableError prevents BullMQ from retrying the job.
 */
export class PermanentJobError extends UnrecoverableError {
  constructor(message, code = 'PERMANENT_JOB_ERROR', details = null) {
    super(message);
    this.name = 'PermanentJobError';
    this.code = code;
    this.details = details;
    this.isPermanent = true;
  }
}

/**
 * Transient failure (e.g., temporary network/service unavailability).
 * BullMQ will retry this job according to the queue's exponential backoff policy.
 */
export class TransientJobError extends Error {
  constructor(message, code = 'TRANSIENT_JOB_ERROR', details = null) {
    super(message);
    this.name = 'TransientJobError';
    this.code = code;
    this.details = details;
    this.isTransient = true;
  }
}
