import crypto from 'crypto';
import env from '../config/env.js';
import ApiError from '../utils/ApiError.js';

export function requireInternalLlmAccess(req, res, next) {
  const configuredSecret = env.llm?.internalSecret;
  const providedSecret = req.headers['x-internal-llm-key'];

  if (!configuredSecret) {
    return next(
      new ApiError(503, 'INTERNAL_LLM_NOT_CONFIGURED', 'Internal LLM endpoint access is not configured')
    );
  }

  if (typeof providedSecret !== 'string' || !providedSecret) {
    return next(
      new ApiError(403, 'INTERNAL_ACCESS_DENIED', 'Missing internal LLM authorization header')
    );
  }

  const expectedBuf = Buffer.from(configuredSecret, 'utf8');
  const providedBuf = Buffer.from(providedSecret, 'utf8');

  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return next(
      new ApiError(403, 'INTERNAL_ACCESS_DENIED', 'Invalid internal LLM authorization header')
    );
  }

  return next();
}
