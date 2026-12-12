import env from '../../../config/env.js';
import { geospatialClient } from '../../../clients/geospatial.client.js';
import { executeCrossServiceUpload } from '../../artifacts/artifact.service.js';
import { RasterArtifact } from '../../artifacts/rasterArtifact.model.js';
import { FarmObservation } from '../../observations/farmObservation.model.js';
import { appendObservationIdempotently } from '../observationWriter.js';
import { getCdseAccessToken } from './cdseAuth.js';
import ApiError from '../../../utils/ApiError.js';

const PROCESSING_VERSION = 'phase-4-v1';

const DEM_EVALSCRIPT = `//VERSION=3
function setup() {
  return {
    input: ["DEM"],
    output: { bands: 1, sampleType: "FLOAT32" }
  };
}
function evaluatePixel(sample) {
  return [sample.DEM];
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

function buildDemCacheKey({ farmId, boundaryId, boundaryVersion, datasetVersion, resolutionMeters }) {
  return `copernicus-dem:${farmId}:${boundaryId}:v${boundaryVersion}:${datasetVersion}:${resolutionMeters}m:${PROCESSING_VERSION}`;
}

function buildArtifactProcessingKey({ boundaryVersion, datasetVersion, resolutionMeters }) {
  return `${PROCESSING_VERSION}:v${boundaryVersion}:${datasetVersion}:${resolutionMeters}m`;
}

export class CopernicusDemProvider {
  constructor({
    cdseConfig = env.providers.cdse,
    fetchImpl = fetch,
    storageClient = geospatialClient,
  } = {}) {
    this.name = 'copernicus-dem';
    this.cdseConfig = cdseConfig;
    this.fetchImpl = fetchImpl;
    this.storageClient = storageClient;
  }

  async _findReusableDem({ farm, boundary, datasetVersion, resolutionMeters }) {
    const deduplicationKey = buildDemCacheKey({
      farmId: farm._id,
      boundaryId: boundary._id,
      boundaryVersion: boundary.version,
      datasetVersion,
      resolutionMeters,
    });
    const artifactProcessingKey = buildArtifactProcessingKey({
      boundaryVersion: boundary.version,
      datasetVersion,
      resolutionMeters,
    });

    const existingArtifact = await RasterArtifact.findOne({
      farmId: farm._id,
      boundaryId: boundary._id,
      source: this.name,
      artifactType: 'copernicus_dem',
      processingVersion: artifactProcessingKey,
      status: 'VERIFIED',
    }).lean();

    if (!existingArtifact) {
      return null;
    }

    const existingObs = await FarmObservation.findOne({
      deduplicationKey,
      boundaryId: boundary._id,
      boundaryVersion: boundary.version,
    }).lean();

    if (!existingObs) {
      return null;
    }

    return {
      status: 'reused',
      message: `Reused existing verified ${datasetVersion} (${resolutionMeters}m) DEM artifact for boundary v${boundary.version}`,
      observationIds: [existingObs._id],
      artifactIds: [existingArtifact._id],
    };
  }

  async _fetchAndPersistDem({ farm, boundary, runId, requestId, token, datasetVersion, resolutionMeters }) {
    const bbox = computeBbox(boundary.geometry);
    const deduplicationKey = buildDemCacheKey({
      farmId: farm._id,
      boundaryId: boundary._id,
      boundaryVersion: boundary.version,
      datasetVersion,
      resolutionMeters,
    });
    const artifactProcessingKey = buildArtifactProcessingKey({
      boundaryVersion: boundary.version,
      datasetVersion,
      resolutionMeters,
    });

    const artifact = await executeCrossServiceUpload({
      farmId: farm._id,
      boundaryId: boundary._id,
      runId: String(runId),
      source: this.name,
      artifactType: 'copernicus_dem',
      contentType: 'image/tiff',
      processingVersion: artifactProcessingKey,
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
                    type: 'dem',
                    dataFilter: { demInstance: datasetVersion },
                  },
                ],
              },
              output: {
                resx: Number(
                  (
                    resolutionMeters /
                    (111320 *
                      Math.max(Math.cos((((bbox[1] + bbox[3]) / 2) * Math.PI) / 180), 0.1))
                  ).toFixed(8)
                ),
                resy: Number((resolutionMeters / 110574).toFixed(8)),
                responses: [{ identifier: 'default', format: { type: 'image/tiff' } }],
              },
              evalscript: DEM_EVALSCRIPT,
            },
            contentType: 'image/tiff',
            metadata: {
              farmId: String(farm._id),
              boundaryId: String(boundary._id),
              boundaryVersion: String(boundary.version),
              demInstance: datasetVersion,
              resolutionMeters: String(resolutionMeters),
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
      observationType: 'copernicus_dem_elevation',
      observedAt: new Date(),
      data: {
        datasetVersion,
        resolutionMeters,
      },
      metadata: {
        bbox,
        processingVersion: artifactProcessingKey,
      },
      artifactIds: [artifact._id],
    });

    return {
      status: 'completed',
      message: `Collected ${datasetVersion} (${resolutionMeters}m) DEM raster for boundary v${boundary.version}`,
      observationIds: [observation._id],
      artifactIds: [artifact._id],
    };
  }

  async collect({ farm, boundary, runId, requestId }) {
    const primaryDataset = this.cdseConfig.demInstance || 'COPERNICUS_30';
    const primaryRes = primaryDataset === 'COPERNICUS_90' ? 90 : 30;

    // Check cache for primary dataset first, then fallback dataset if configured as COPERNICUS_30
    const cachedPrimary = await this._findReusableDem({
      farm,
      boundary,
      datasetVersion: primaryDataset,
      resolutionMeters: primaryRes,
    });
    if (cachedPrimary) return cachedPrimary;

    if (primaryDataset === 'COPERNICUS_30') {
      const cachedFallback = await this._findReusableDem({
        farm,
        boundary,
        datasetVersion: 'COPERNICUS_90',
        resolutionMeters: 90,
      });
      if (cachedFallback) return cachedFallback;
    }

    const token = await getCdseAccessToken({
      providerName: this.name,
      cdseConfig: this.cdseConfig,
      fetchImpl: this.fetchImpl,
    });

    try {
      return await this._fetchAndPersistDem({
        farm,
        boundary,
        runId,
        requestId,
        token,
        datasetVersion: primaryDataset,
        resolutionMeters: primaryRes,
      });
    } catch (err) {
      const isEntitlementDenied30 =
        primaryDataset === 'COPERNICUS_30' &&
        err instanceof ApiError &&
        err.statusCode === 403 &&
        (err.code === 'PROVIDER_ENTITLEMENT_DENIED' || err.code === 'PROVIDER_UNAUTHORIZED');

      if (!isEntitlementDenied30) {
        throw err;
      }

      // Fallback to COPERNICUS_90 (90m) when account lacks COPERNICUS_30 entitlement
      return this._fetchAndPersistDem({
        farm,
        boundary,
        runId,
        requestId,
        token,
        datasetVersion: 'COPERNICUS_90',
        resolutionMeters: 90,
      });
    }
  }
}
