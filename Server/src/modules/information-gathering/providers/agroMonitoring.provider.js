import env from '../../../config/env.js';
import { ProviderPolygonMapping } from '../../provider-mappings/providerPolygonMapping.model.js';
import { appendObservationIdempotently } from '../observationWriter.js';
import { ProviderError, fetchWithTimeout, parseRetryAfterMs } from './providerErrors.js';

export class AgroMonitoringProvider {
  constructor({
    config = env.providers.agroMonitoring,
    fetchImpl = fetch,
  } = {}) {
    this.name = 'agromonitoring';
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  _validateBoundaryArea(boundary) {
    const areaHa = boundary.areaSqMeters / 10_000;
    if (areaHa < this.config.minAreaHa || areaHa > this.config.maxAreaHa) {
      throw new ProviderError({
        provider: this.name,
        code: 'UNSUPPORTED_AREA_SIZE',
        message: `Boundary area (${areaHa.toFixed(2)} ha) is outside AgroMonitoring supported range (${this.config.minAreaHa}–${this.config.maxAreaHa} ha)`,
        retryable: false,
        statusCode: 422,
      });
    }
  }

  async _ensureExternalPolygon({ farm, boundary }) {
    const existingMapping = await ProviderPolygonMapping.findOne({
      boundaryId: boundary._id,
      provider: this.name,
      providerAccountId: this.config.accountId,
      status: 'active',
    }).lean();

    if (existingMapping) {
      return existingMapping.externalPolygonId;
    }

    const url = `${this.config.baseUrl}/polygons?appid=${encodeURIComponent(this.config.apiKey)}`;
    const response = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `${farm.name} v${boundary.version}`.slice(0, 100),
          geo_json: {
            type: 'Feature',
            properties: {},
            geometry: boundary.geometry,
          },
        }),
      },
      { provider: this.name, fetchImpl: this.fetchImpl }
    );

    if (response.status === 401 || response.status === 403) {
      throw new ProviderError({
        provider: this.name,
        code: 'PROVIDER_AUTH_FAILED',
        message: 'AgroMonitoring API key is invalid or unauthorized',
        retryable: false,
        statusCode: 401,
      });
    }

    if (response.status === 429) {
      throw new ProviderError({
        provider: this.name,
        code: 'PROVIDER_RATE_LIMITED',
        message: 'AgroMonitoring polygon creation rate limited',
        retryable: true,
        retryAfterMs: parseRetryAfterMs(response.headers?.get?.('retry-after')),
        statusCode: 429,
      });
    }

    if (response.status === 400 || response.status === 422) {
      throw new ProviderError({
        provider: this.name,
        code: 'PROVIDER_POLYGON_REJECTED',
        message: `AgroMonitoring rejected polygon creation (HTTP ${response.status})`,
        retryable: false,
        statusCode: response.status,
      });
    }

    if (!response.ok) {
      throw new ProviderError({
        provider: this.name,
        code: 'PROVIDER_POLYGON_ERROR',
        message: `AgroMonitoring polygon creation failed (HTTP ${response.status})`,
        retryable: response.status >= 500,
        statusCode: response.status,
      });
    }

    const polyData = await response.json().catch(() => null);
    if (!polyData?.id) {
      throw new ProviderError({
        provider: this.name,
        code: 'INVALID_PROVIDER_RESPONSE',
        message: 'AgroMonitoring polygon response missing id',
        retryable: false,
        statusCode: 502,
      });
    }

    try {
      await ProviderPolygonMapping.create({
        farmId: farm._id,
        boundaryId: boundary._id,
        provider: this.name,
        providerAccountId: this.config.accountId,
        externalPolygonId: String(polyData.id),
        status: 'active',
      });
    } catch (err) {
      if (err.code !== 11000) throw err;
    }

    return String(polyData.id);
  }

  async collect({ farm, boundary }) {
    if (!this.config.apiKey) {
      throw new ProviderError({
        provider: this.name,
        code: 'PROVIDER_NOT_CONFIGURED',
        message: 'AGROMONITORING_API_KEY is required for AgroMonitoring',
        retryable: false,
        statusCode: 503,
      });
    }

    this._validateBoundaryArea(boundary);

    const externalPolygonId = await this._ensureExternalPolygon({ farm, boundary });
    const soilUrl = `${this.config.baseUrl}/soil?polyid=${encodeURIComponent(
      externalPolygonId
    )}&appid=${encodeURIComponent(this.config.apiKey)}`;

    const response = await fetchWithTimeout(
      soilUrl,
      { method: 'GET' },
      { provider: this.name, fetchImpl: this.fetchImpl }
    );

    if (response.status === 401 || response.status === 403) {
      throw new ProviderError({
        provider: this.name,
        code: 'PROVIDER_AUTH_FAILED',
        message: 'AgroMonitoring API key is invalid or unauthorized',
        retryable: false,
        statusCode: 401,
      });
    }

    if (response.status === 429) {
      throw new ProviderError({
        provider: this.name,
        code: 'PROVIDER_RATE_LIMITED',
        message: 'AgroMonitoring soil API rate limited',
        retryable: true,
        retryAfterMs: parseRetryAfterMs(response.headers?.get?.('retry-after')),
        statusCode: 429,
      });
    }

    if (response.status === 404) {
      return {
        status: 'no_data',
        message: 'AgroMonitoring returned no soil data for this polygon yet.',
        observationIds: [],
        artifactIds: [],
      };
    }

    if (!response.ok) {
      throw new ProviderError({
        provider: this.name,
        code: 'PROVIDER_SOIL_ERROR',
        message: `AgroMonitoring soil endpoint returned HTTP ${response.status}`,
        retryable: response.status >= 500,
        statusCode: response.status,
      });
    }

    const soilData = await response.json().catch(() => null);
    if (!soilData || typeof soilData.dt !== 'number') {
      throw new ProviderError({
        provider: this.name,
        code: 'INVALID_PROVIDER_RESPONSE',
        message: 'AgroMonitoring soil response missing timestamp (dt)',
        retryable: false,
        statusCode: 502,
      });
    }

    const observedAt = new Date(soilData.dt * 1000);
    const deduplicationKey = `agromonitoring:${boundary._id}:${externalPolygonId}:${soilData.dt}`;

    const { observation } = await appendObservationIdempotently({
      farmId: farm._id,
      boundaryId: boundary._id,
      boundaryVersion: boundary.version,
      deduplicationKey,
      source: this.name,
      observationType: 'soil_conditions',
      observedAt,
      data: {
        surfaceTempKelvin: soilData.t0 ?? null,
        soilTemp10cmKelvin: soilData.t10 ?? null,
        soilMoistureM3M3: soilData.moisture ?? null,
        methodology: 'provider_modeled',
      },
      metadata: {
        externalPolygonId,
        rawResponse: soilData,
      },
      artifactIds: [],
    });

    return {
      status: 'completed',
      message: 'Collected AgroMonitoring modeled soil data',
      observationIds: [observation._id],
      artifactIds: [],
    };
  }
}
