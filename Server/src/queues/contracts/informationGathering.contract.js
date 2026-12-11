import { z } from 'zod';
import mongoose from 'mongoose';
import { PermanentJobError } from '../../workers/errors.js';

export const INFORMATION_GATHERING_CONTRACT_VERSION = '1.0';

const objectIdStringSchema = z
  .string()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), {
    message: 'Must be a valid 24-character ObjectId string',
  });

export const informationGatheringJobSchema = z.object({
  contractVersion: z
    .literal(INFORMATION_GATHERING_CONTRACT_VERSION)
    .default(INFORMATION_GATHERING_CONTRACT_VERSION),
  farmId: objectIdStringSchema,
  boundaryId: objectIdStringSchema,
  triggeredBy: z.string().trim().min(1, 'triggeredBy is required').max(120),
  requestId: z.string().trim().min(1, 'requestId is required').max(120),
});

/**
 * Validates an Information Gathering job payload against the versioned Zod contract.
 * Throws PermanentJobError (UnrecoverableError) on invalid input so BullMQ does not retry.
 */
export function validateInformationGatheringPayload(payload) {
  const result = informationGatheringJobSchema.safeParse(payload);
  if (!result.success) {
    throw new PermanentJobError(
      'Invalid information-gathering job payload',
      'INVALID_JOB_PAYLOAD',
      result.error.errors
    );
  }
  return result.data;
}
