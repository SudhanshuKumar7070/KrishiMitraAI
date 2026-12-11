import crypto from 'crypto';
import env from '../config/env.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';

function validatePositiveTimeout(value, label) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new ApiError(400, `Invalid ${label} configuration: ${value}`, 'INVALID_TIMEOUT_CONFIG');
  }
  return value;
}

/**
 * Reusable HTTP client for communicating with the internal Python FastAPI Geospatial Service.
 * Handles timeouts, X-Request-Id propagation, response validation, and structured error mapping.
 */
export class GeospatialClient {
  constructor({
    baseUrl = env.geospatialService.url,
    timeoutMs = env.geospatialService.timeoutMs,
    rasterTimeoutMs = env.geospatialService.rasterTimeoutMs,
    fetchImpl = fetch,
  } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = validatePositiveTimeout(timeoutMs, 'GEOSPATIAL_SERVICE_TIMEOUT_MS');
    this.rasterTimeoutMs = validatePositiveTimeout(
      rasterTimeoutMs,
      'GEOSPATIAL_RASTER_TIMEOUT_MS'
    );
    this.fetchImpl = fetchImpl;
  }

  async _request(
    path,
    { method = 'GET', body, requestId, timeoutMs = this.timeoutMs, signal = null } = {}
  ) {
    const effectiveTimeoutMs = validatePositiveTimeout(timeoutMs, 'request timeoutMs');
    const traceId = requestId || crypto.randomUUID();
    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        throw new ApiError(499, 'Geospatial request cancelled by caller', 'GEOSPATIAL_CANCELLED');
      }
      signal.addEventListener('abort', onParentAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);

    const startTime = Date.now();

    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-Request-Id': traceId,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const durationMs = Date.now() - startTime;
      let payload;

      try {
        payload = await response.json();
      } catch {
        throw new ApiError(
          502,
          'Geospatial service returned an invalid JSON response',
          'GEOSPATIAL_INVALID_RESPONSE'
        );
      }

      if (!response.ok || payload?.success === false) {
        const errCode = payload?.error?.code || 'GEOSPATIAL_SERVICE_ERROR';
        const errMsg = payload?.error?.message || `Geospatial service error (${response.status})`;
        const errDetails = payload?.error?.details || null;

        logger.warn(
          { requestId: traceId, path, statusCode: response.status, code: errCode, durationMs },
          'Geospatial service returned error response'
        );

        if (response.status >= 400 && response.status < 500) {
          throw new ApiError(response.status, errMsg, errCode, errDetails);
        }

        throw new ApiError(502, errMsg, errCode, errDetails);
      }

      if (!payload?.data) {
        throw new ApiError(
          502,
          'Geospatial service response is missing data payload',
          'GEOSPATIAL_INVALID_RESPONSE'
        );
      }

      logger.info(
        { requestId: traceId, path, statusCode: response.status, durationMs },
        'Geospatial service request succeeded'
      );

      return payload;
    } catch (err) {
      if (err instanceof ApiError) {
        throw err;
      }

      const durationMs = Date.now() - startTime;
      if (err.name === 'AbortError') {
        if (signal?.aborted) {
          throw new ApiError(499, 'Geospatial request cancelled by caller', 'GEOSPATIAL_CANCELLED');
        }
        logger.error(
          { requestId: traceId, path, timeoutMs: effectiveTimeoutMs, durationMs },
          'Geospatial service request timed out'
        );
        throw new ApiError(
          504,
          `Geospatial service timed out after ${effectiveTimeoutMs}ms`,
          'GEOSPATIAL_SERVICE_TIMEOUT'
        );
      }

      logger.error(
        { requestId: traceId, path, durationMs, err: { message: err.message, code: err.code } },
        'Failed to connect to geospatial service'
      );
      throw new ApiError(
        503,
        'Geospatial service is currently unavailable',
        'GEOSPATIAL_SERVICE_UNAVAILABLE'
      );
    } finally {
      clearTimeout(timer);
      if (signal) {
        signal.removeEventListener('abort', onParentAbort);
      }
    }
  }

  async checkReadiness(requestId) {
    return this._request('/health/ready', { method: 'GET', requestId });
  }

  async validateGeometry(geometry, requestId) {
    return this._request('/api/v1/geometry/validate', {
      method: 'POST',
      body: { geometry },
      requestId,
    });
  }

  async analyzeGeometry(geometry, requestId) {
    return this._request('/api/v1/geometry/analyze', {
      method: 'POST',
      body: { geometry },
      requestId,
    });
  }

  async checkStorageObjectExists(objectKey, requestId) {
    const encoded = encodeURIComponent(objectKey);
    return this._request(`/api/v1/storage/objects/exists?key=${encoded}`, {
      method: 'GET',
      requestId,
    });
  }

  async getStorageObjectMetadata(objectKey, requestId) {
    const encoded = encodeURIComponent(objectKey);
    return this._request(`/api/v1/storage/objects/metadata?key=${encoded}`, {
      method: 'GET',
      requestId,
    });
  }

  async fetchAndUploadRaster(payload, requestId, options = {}) {
    return this._request('/api/v1/storage/objects/fetch-and-upload', {
      method: 'POST',
      body: payload,
      requestId,
      timeoutMs: options.timeoutMs ?? this.rasterTimeoutMs,
      signal: options.signal ?? null,
    });
  }

  async analyzeRasters(payload, requestId, options = {}) {
    return this._request('/api/v1/raster/analyze', {
      method: 'POST',
      body: payload,
      requestId,
      timeoutMs: options.timeoutMs ?? this.rasterTimeoutMs,
      signal: options.signal ?? null,
    });
  }
}

export const geospatialClient = new GeospatialClient();
