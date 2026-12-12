import env from '../../../config/env.js';
import { geospatialClient } from '../../../clients/geospatial.client.js';
import { executeCrossServiceUpload } from '../../artifacts/artifact.service.js';
import { appendObservationIdempotently } from '../observationWriter.js';
import { getCdseAccessToken } from './cdseAuth.js';
import { ProviderError, fetchWithTimeout, parseRetryAfterMs } from './providerErrors.js';

const SENTINEL2_BANDS = ['B02', 'B04', 'B05', 'B08', 'B11'];

const SENTINEL2_EVALSCRIPT = `//VERSION=3
function setup() {
  return {
    input: [{ bands: ["B02", "B04", "B05", "B08", "B11", "dataMask"] }],
    output: { bands: 6, sampleType: "FLOAT32" }
  };
}
function evaluatePixel(sample) {
  return [sample.B02, sample.B04, sample.B05, sample.B08, sample.B11, sample.dataMask];
}`;

function computeBbox(geometry) {
  const coords = geometry.coordinates[0];
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of coords) {
    if (lng < minLng) minLng = lng;
    if (lat < minLat) minLat = lat;
    if (lng > maxLng) maxLng = lng;
    if (lat > maxLat) maxLat = lat;
  }
  return [minLng, minLat, maxLng, maxLat];
}

export class Sentinel2Provider {
  constructor({
    cdseConfig = env.providers.cdse,
    fetchImpl = fetch,
    storageClient = geospatialClient,
  } = {}) {
    this.name = 'sentinel-2';
    this.cdseConfig = cdseConfig;
    this.fetchImpl = fetchImpl;
    this.storageClient = storageClient;
  }

  async searchScenes({ boundary, now = new Date() }) {
    const toIso = now.toISOString();
    const fromDate = new Date(
      now.getTime() - this.cdseConfig.lookbackDays * 24 * 60 * 60 * 1000
    );
    const fromIso = fromDate.toISOString();

    const response = await fetchWithTimeout(
      this.cdseConfig.stacSearchUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          collections: ['sentinel-2-l2a'],
          datetime: `${fromIso}/${toIso}`,
          intersects: boundary.geometry,
          query: {
            'eo:cloud_cover': { lte: this.cdseConfig.maxCloudCoverPercent },
          },
          limit: 10,
        }),
      },
      { provider: this.name, fetchImpl: this.fetchImpl }
    );

    if (response.status === 429) {
      throw new ProviderError({
        provider: this.name,
        code: 'PROVIDER_RATE_LIMITED',
        message: 'Copernicus STAC search rate limited',
        retryable: true,
        retryAfterMs: parseRetryAfterMs(response.headers?.get?.('retry-after')),
        statusCode: 429,
      });
    }

    if (!response.ok) {
      throw new ProviderError({
        provider: this.name,
        code: 'STAC_SEARCH_FAILED',
        message: `Sentinel-2 STAC search returned HTTP ${response.status}`,
        retryable: response.status >= 500,
        statusCode: response.status,
      });
    }

    const stacBody = await response.json().catch(() => null);
    if (!stacBody || !Array.isArray(stacBody.features)) {
      throw new ProviderError({
        provider: this.name,
        code: 'INVALID_PROVIDER_RESPONSE',
        message: 'Sentinel-2 STAC response missing features array',
        retryable: false,
        statusCode: 502,
      });
    }

    return stacBody.features;
  }

  async collect({ farm, boundary, runId, requestId }) {
    const token = await getCdseAccessToken({
      providerName: this.name,
      cdseConfig: this.cdseConfig,
      fetchImpl: this.fetchImpl,
    });

    const scenes = await this.searchScenes({ boundary });
    if (scenes.length === 0) {
      return {
        status: 'no_data',
        message: `No Sentinel-2 L2A scenes found within ${this.cdseConfig.lookbackDays} days under ${this.cdseConfig.maxCloudCoverPercent}% cloud cover.`,
        observationIds: [],
        artifactIds: [],
      };
    }

    // Pick lowest cloud cover, then most recent acquisition
    const sorted = [...scenes].sort((a, b) => {
      const ccA = a.properties?.['eo:cloud_cover'] ?? 100;
      const ccB = b.properties?.['eo:cloud_cover'] ?? 100;
      if (ccA !== ccB) return ccA - ccB;
      return Date.parse(b.properties?.datetime || 0) - Date.parse(a.properties?.datetime || 0);
    });

    const selected = sorted[0];
    const sceneId = selected.id || 'unknown-scene';
    const observedAtStr = selected.properties?.datetime;
    const observedAt = observedAtStr ? new Date(observedAtStr) : new Date();
    const cloudCover = selected.properties?.['eo:cloud_cover'] ?? null;

    const deduplicationKey = `sentinel-2:${boundary._id}:${sceneId}`;
    const bbox = computeBbox(boundary.geometry);
    const acqStart = new Date(observedAt.getTime() - 60_000).toISOString();
    const acqEnd = new Date(observedAt.getTime() + 60_000).toISOString();

    const artifact = await executeCrossServiceUpload({
      farmId: farm._id,
      boundaryId: boundary._id,
      runId: String(runId),
      source: this.name,
      artifactType: 'sentinel2_l2a_bands',
      contentType: 'image/tiff',
      processingVersion: 'phase-4-v1',
      uploadFn: async (approvedKey) => {
        const res = await this.storageClient.fetchAndUploadRaster(
          {
            objectKey: approvedKey,
            url: this.cdseConfig.processUrl,
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
              Accept: 'image/tiff',
            },
            jsonBody: {
              input: {
                bounds: {
                  bbox,
                  geometry: boundary.geometry,
                  properties: { crs: 'http://www.opengis.net/def/crs/OGC/1.3/CRS84' },
                },
                data: [
                  {
                    type: 'sentinel-2-l2a',
                    dataFilter: {
                      timeRange: { from: acqStart, to: acqEnd },
                      maxCloudCoverage: this.cdseConfig.maxCloudCoverPercent,
                    },
                  },
                ],
              },
              output: {
                resx: Number(
                  (
                    10 /
                    (111320 *
                      Math.max(Math.cos((((bbox[1] + bbox[3]) / 2) * Math.PI) / 180), 0.1))
                  ).toFixed(8)
                ),
                resy: Number((10 / 110574).toFixed(8)),
                responses: [{ identifier: 'default', format: { type: 'image/tiff' } }],
              },
              evalscript: SENTINEL2_EVALSCRIPT,
            },
            contentType: 'image/tiff',
            metadata: {
              farmId: String(farm._id),
              boundaryId: String(boundary._id),
              sceneId: String(sceneId),
            },
          },
          requestId
        );
        return res.data;
      },
    });

    const { observation } = await appendObservationIdempotently({
      farmId: farm._id,
      boundaryId: boundary._id,
      boundaryVersion: boundary.version,
      deduplicationKey,
      source: this.name,
      observationType: 'sentinel2_l2a_bands',
      observedAt,
      data: {
        sceneId,
        bands: SENTINEL2_BANDS,
        cloudCoverPercent: cloudCover,
        spatialResolutionMeters: 10,
      },
      metadata: {
        collection: 'sentinel-2-l2a',
        stacItemLinks: selected.links || [],
        bbox,
      },
      artifactIds: [artifact._id],
    });

    return {
      status: 'completed',
      message: `Collected Sentinel-2 L2A scene ${sceneId}`,
      observationIds: [observation._id],
      artifactIds: [artifact._id],
    };
  }
}
