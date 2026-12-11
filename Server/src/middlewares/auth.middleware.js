import mongoose from 'mongoose';
import ApiError from '../utils/ApiError.js';

export const DEFAULT_DEMO_USER_ID = '000000000000000000000001';

/**
 * Resolves the authenticated user context.
 * Uses `x-user-id` header if provided (validated as ObjectId),
 * or falls back to the demo farmer ID in non-strict mode.
 */
export const authenticate = (req, _res, next) => {
  const headerUserId = req.headers['x-user-id'];

  if (headerUserId !== undefined) {
    if (typeof headerUserId !== 'string' || !mongoose.Types.ObjectId.isValid(headerUserId)) {
      return next(new ApiError(401, 'Invalid authentication user identifier', 'UNAUTHORIZED'));
    }
    req.user = { id: new mongoose.Types.ObjectId(headerUserId) };
    return next();
  }

  req.user = { id: new mongoose.Types.ObjectId(DEFAULT_DEMO_USER_ID) };
  return next();
};
