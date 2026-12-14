import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import env from '../config/env.js';
import ApiError from '../utils/ApiError.js';

/**
 * Resolves the authenticated user context from a Bearer JWT access token.
 * In NODE_ENV=test only, `x-user-id` remains supported for existing integration suites.
 */
export const authenticate = (req, _res, next) => {
  const authHeader = req.headers.authorization;

  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (!token) {
      return next(new ApiError(401, 'Missing authentication credentials', 'UNAUTHORIZED'));
    }

    try {
      const decoded = jwt.verify(token, env.auth.jwtAccessSecret);
      if (!decoded?.sub || !mongoose.Types.ObjectId.isValid(decoded.sub)) {
        return next(new ApiError(401, 'Invalid authentication token', 'UNAUTHORIZED'));
      }
      req.user = {
        id: new mongoose.Types.ObjectId(decoded.sub),
        phone: decoded.phone,
        name: decoded.name,
        role: decoded.role || 'farmer',
      };
      return next();
    } catch {
      return next(
        new ApiError(401, 'Authentication token is invalid or expired', 'TOKEN_EXPIRED')
      );
    }
  }

  if (env.nodeEnv === 'test') {
    const headerUserId = req.headers['x-user-id'];
    if (headerUserId !== undefined) {
      if (typeof headerUserId !== 'string' || !mongoose.Types.ObjectId.isValid(headerUserId)) {
        return next(new ApiError(401, 'Invalid authentication user identifier', 'UNAUTHORIZED'));
      }
      req.user = { id: new mongoose.Types.ObjectId(headerUserId) };
      return next();
    }
  }

  return next(new ApiError(401, 'Missing authentication credentials', 'UNAUTHORIZED'));
};
