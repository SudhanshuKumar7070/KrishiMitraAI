import { FarmObservation } from '../observations/farmObservation.model.js';

/**
 * Appends a FarmObservation idempotently using `deduplicationKey`.
 * Never overwrites historical observations; if a matching deduplicationKey already exists,
 * returns the existing record cleanly.
 */
export async function appendObservationIdempotently(doc) {
  if (doc.deduplicationKey) {
    const existing = await FarmObservation.findOne({
      deduplicationKey: doc.deduplicationKey,
    }).lean();
    if (existing) {
      return { observation: existing, created: false };
    }
  }

  try {
    const created = await FarmObservation.create({
      ...doc,
      ingestedAt: doc.ingestedAt || new Date(),
    });
    return { observation: created.toObject(), created: true };
  } catch (err) {
    if (err.code === 11000 && doc.deduplicationKey) {
      const existing = await FarmObservation.findOne({
        deduplicationKey: doc.deduplicationKey,
      }).lean();
      if (existing) {
        return { observation: existing, created: false };
      }
    }
    throw err;
  }
}
