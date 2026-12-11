import crypto from 'crypto';
import { Farm } from '../farms/farm.model.js';
import { FarmBoundary } from '../boundaries/farmBoundary.model.js';
import { FarmObservation } from '../observations/farmObservation.model.js';
import { RasterArtifact } from '../artifacts/rasterArtifact.model.js';
import { verifyFarmOwnership } from '../farms/farm.service.js';
import { geospatialClient } from '../../clients/geospatial.client.js';
import { FarmIntelligenceSnapshot } from './farmIntelligenceSnapshot.model.js';
import ApiError from '../../utils/ApiError.js';

export const INTELLIGENCE_PROCESSING_VERSION = 'intel-v1.0';

function buildInputHash({ boundaryId, boundaryVersion, observationIds, artifactIds, processingVersion }) {
  const payload = JSON.stringify({
    boundaryId: String(boundaryId),
    boundaryVersion,
    observationIds: observationIds.map(String).sort(),
    artifactIds: artifactIds.map(String).sort(),
    processingVersion,
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function buildMetric({
  value,
  unit,
  dataType,
  source,
  observedAt = null,
  spatialResolution = null,
  quality = null,
  interpretationNote = null,
}) {
  return {
    value: value ?? null,
    unit,
    dataType,
    source,
    observedAt,
    spatialResolution,
    quality,
    interpretationNote,
  };
}

export async function generateIntelligenceSnapshot({
  farmId,
  ownerId,
  boundaryId,
  requestId,
  rasterClient = geospatialClient,
}) {
  const farm = ownerId
    ? await verifyFarmOwnership(farmId, ownerId)
    : await Farm.findById(farmId);

  if (!farm) {
    throw new ApiError(404, 'Farm not found', 'FARM_NOT_FOUND');
  }

  const targetBoundaryId = boundaryId || farm.currentBoundaryId;
  if (!targetBoundaryId) {
    throw new ApiError(
      400,
      'A confirmed farm boundary is required to generate farm intelligence',
      'CONFIRMED_BOUNDARY_REQUIRED'
    );
  }

  const boundary = await FarmBoundary.findOne({
    _id: targetBoundaryId,
    farmId: farm._id,
    status: 'confirmed',
  }).lean();

  if (!boundary) {
    throw new ApiError(
      400,
      'Confirmed boundary not found for this farm',
      'CONFIRMED_BOUNDARY_REQUIRED'
    );
  }

  const [observations, artifacts] = await Promise.all([
    FarmObservation.find({ farmId: farm._id, boundaryId: boundary._id })
      .sort({ observedAt: -1 })
      .lean(),
    RasterArtifact.find({
      farmId: farm._id,
      boundaryId: boundary._id,
      status: 'VERIFIED',
    })
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  const latestSoilObs = observations.find(
    (o) => o.source === 'agromonitoring' && o.observationType === 'soil_conditions'
  );
  const latestS2Obs = observations.find(
    (o) => o.source === 'sentinel-2' && o.observationType === 'sentinel2_l2a_bands'
  );
  const latestDemObs = observations.find(
    (o) => o.source === 'copernicus-dem' && o.observationType === 'copernicus_dem_elevation'
  );

  const s2Artifact = artifacts.find((a) => a.source === 'sentinel-2');
  const demArtifact = artifacts.find((a) => a.source === 'copernicus-dem');

  const sourceObservationIds = [latestSoilObs, latestS2Obs, latestDemObs]
    .filter(Boolean)
    .map((o) => o._id);
  const sourceArtifactIds = [s2Artifact, demArtifact].filter(Boolean).map((a) => a._id);

  const inputHash = buildInputHash({
    boundaryId: boundary._id,
    boundaryVersion: boundary.version,
    observationIds: sourceObservationIds,
    artifactIds: sourceArtifactIds,
    processingVersion: INTELLIGENCE_PROCESSING_VERSION,
  });

  // Idempotent return if snapshot for exact inputs + processingVersion already exists
  const existingSnapshot = await FarmIntelligenceSnapshot.findOne({
    farmId: farm._id,
    boundaryId: boundary._id,
    inputHash,
    processingVersion: INTELLIGENCE_PROCESSING_VERSION,
  }).lean();

  if (existingSnapshot) {
    await updateFarmSnapshotPointerSafely(farm._id, existingSnapshot);
    return existingSnapshot;
  }

  let rasterAnalysis = { sentinel2: null, dem: null };
  const limitations = [];

  if (s2Artifact || demArtifact) {
    const rasterRes = await rasterClient.analyzeRasters(
      {
        geometry: boundary.geometry,
        sentinel2ObjectKey: s2Artifact ? s2Artifact.objectKey : null,
        demObjectKey: demArtifact ? demArtifact.objectKey : null,
      },
      requestId
    );
    rasterAnalysis = rasterRes.data || { sentinel2: null, dem: null };
  }

  // 1. Soil Metrics (AgroMonitoring — explicitly modelled, NOT direct sensor measurements)
  const soilMetrics = {};
  if (latestSoilObs) {
    soilMetrics.soilMoisture = buildMetric({
      value: latestSoilObs.data?.soilMoistureM3M3 ?? null,
      unit: 'm3/m3',
      dataType: 'modelled',
      source: 'agromonitoring',
      observedAt: latestSoilObs.observedAt,
      quality: 'provider_modelled',
      interpretationNote:
        'Provider-modelled topsoil moisture; not a direct in-situ sensor measurement.',
    });
    soilMetrics.surfaceTemperature = buildMetric({
      value: latestSoilObs.data?.surfaceTempKelvin ?? null,
      unit: 'kelvin',
      dataType: 'modelled',
      source: 'agromonitoring',
      observedAt: latestSoilObs.observedAt,
      quality: 'provider_modelled',
      interpretationNote: 'Provider-modelled surface temperature.',
    });
    soilMetrics.soilTemperature10cm = buildMetric({
      value: latestSoilObs.data?.soilTemp10cmKelvin ?? null,
      unit: 'kelvin',
      dataType: 'modelled',
      source: 'agromonitoring',
      observedAt: latestSoilObs.observedAt,
      quality: 'provider_modelled',
      interpretationNote: 'Provider-modelled 10 cm depth soil temperature.',
    });
  } else {
    limitations.push('AgroMonitoring modelled soil conditions are not available for this boundary.');
  }

  // 2. Vegetation Metrics (Sentinel-2 — derived optical indices)
  const vegetationMetrics = {};
  const s2Indices = rasterAnalysis.sentinel2?.indices;
  if (s2Indices && latestS2Obs) {
    const s2ObservedAt = latestS2Obs.observedAt;
    const s2Quality = {
      sceneId: latestS2Obs.data?.sceneId || null,
      cloudCoverPercent: latestS2Obs.data?.cloudCoverPercent ?? null,
      validPixelRatio: rasterAnalysis.sentinel2.validPixelRatio,
    };

    vegetationMetrics.ndvi = buildMetric({
      value: s2Indices.ndvi?.mean ?? null,
      unit: 'index',
      dataType: 'derived',
      source: 'sentinel-2',
      observedAt: s2ObservedAt,
      spatialResolution: '10m',
      quality: {
        ...s2Quality,
        status: s2Indices.ndvi?.status,
        nativeBandResolutions: { B04: '10m', B08: '10m' },
        outputGridResolution: '10m',
        effectiveResolution: '10m',
      },
      interpretationNote:
        'Vegetation greenness indicator only; not a soil fertility measurement.',
    });
    vegetationMetrics.savi = buildMetric({
      value: s2Indices.savi?.mean ?? null,
      unit: 'index',
      dataType: 'derived',
      source: 'sentinel-2',
      observedAt: s2ObservedAt,
      spatialResolution: '10m',
      quality: {
        ...s2Quality,
        status: s2Indices.savi?.status,
        nativeBandResolutions: { B04: '10m', B08: '10m' },
        outputGridResolution: '10m',
        effectiveResolution: '10m',
      },
      interpretationNote: 'Vegetation index adjusted for soil brightness (L=0.5).',
    });
    vegetationMetrics.bsi = buildMetric({
      value: s2Indices.bsi?.mean ?? null,
      unit: 'index',
      dataType: 'derived',
      source: 'sentinel-2',
      observedAt: s2ObservedAt,
      spatialResolution: '20m',
      quality: {
        ...s2Quality,
        status: s2Indices.bsi?.status,
        reason: s2Indices.bsi?.reason,
        nativeBandResolutions: { B02: '10m', B04: '10m', B08: '10m', B11: '20m' },
        outputGridResolution: '10m',
        effectiveResolution: '20m',
      },
      interpretationNote:
        'Surface bare-soil indicator only (20m effective resolution due to B11); not proof of soil degradation.',
    });
    vegetationMetrics.ndmi = buildMetric({
      value: s2Indices.ndmi?.mean ?? null,
      unit: 'index',
      dataType: 'derived',
      source: 'sentinel-2',
      observedAt: s2ObservedAt,
      spatialResolution: '20m',
      quality: {
        ...s2Quality,
        status: s2Indices.ndmi?.status,
        nativeBandResolutions: { B08: '10m', B11: '20m' },
        outputGridResolution: '10m',
        effectiveResolution: '20m',
      },
      interpretationNote:
        'Vegetation canopy moisture signal (20m effective resolution due to B11); not direct root-zone soil moisture.',
    });

    if (s2Indices.ndvi?.status === 'insufficient_coverage') {
      limitations.push(
        `Sentinel-2 valid pixel coverage (${s2Indices.ndvi.validPixelRatio}) is below the minimum threshold; vegetation indices were withheld.`
      );
    }
  } else {
    limitations.push('Sentinel-2 L2A derived vegetation indices are not available for this boundary.');
  }

  // 3. Terrain Metrics (Copernicus DEM — derived elevation, slope, aspect)
  const terrainMetrics = {};
  const demStats = rasterAnalysis.dem;
  if (demStats && latestDemObs) {
    const demResMeters = latestDemObs.data?.resolutionMeters || 30;
    const demSpatialRes = `${demResMeters}m`;
    terrainMetrics.elevation = buildMetric({
      value: demStats.elevationMeters?.mean ?? null,
      unit: 'meters',
      dataType: 'derived',
      source: 'copernicus-dem',
      observedAt: latestDemObs.observedAt,
      spatialResolution: demSpatialRes,
      quality: {
        datasetVersion: latestDemObs.data?.datasetVersion || null,
        min: demStats.elevationMeters?.min ?? null,
        max: demStats.elevationMeters?.max ?? null,
        status: demStats.elevationMeters?.status,
      },
      interpretationNote: 'Mean terrain elevation above datum.',
    });
    terrainMetrics.slope = buildMetric({
      value: demStats.slopeDegrees?.mean ?? null,
      unit: 'degrees',
      dataType: 'derived',
      source: 'copernicus-dem',
      observedAt: latestDemObs.observedAt,
      spatialResolution: demSpatialRes,
      quality: {
        max: demStats.slopeDegrees?.max ?? null,
        status: demStats.slopeDegrees?.status,
      },
      interpretationNote: 'Mean surface slope derived from DEM.',
    });
    terrainMetrics.aspect = buildMetric({
      value: demStats.meanAspectDegrees ?? null,
      unit: 'degrees',
      dataType: 'derived',
      source: 'copernicus-dem',
      observedAt: latestDemObs.observedAt,
      spatialResolution: demSpatialRes,
      quality: { status: demStats.meanAspectDegrees !== null ? 'ok' : 'unavailable' },
      interpretationNote: 'Circular mean terrain aspect (0° = North, clockwise).',
    });
  } else {
    limitations.push('Copernicus DEM terrain metrics are not available for this boundary.');
  }

  const availableSourcesCount = [
    Boolean(latestSoilObs),
    Boolean(s2Indices && latestS2Obs),
    Boolean(demStats && latestDemObs),
  ].filter(Boolean).length;

  let status = 'insufficient_data';
  if (availableSourcesCount === 3) {
    status = 'complete';
  } else if (availableSourcesCount > 0) {
    status = 'partial';
  }

  const latestSnap = await FarmIntelligenceSnapshot.findOne({
    farmId: farm._id,
    boundaryId: boundary._id,
  })
    .sort({ snapshotVersion: -1 })
    .select('snapshotVersion')
    .lean();

  const nextVersion = latestSnap ? latestSnap.snapshotVersion + 1 : 1;

  const created = await FarmIntelligenceSnapshot.create({
    farmId: farm._id,
    boundaryId: boundary._id,
    boundaryVersion: boundary.version,
    snapshotVersion: nextVersion,
    inputHash,
    status,
    sourceObservationIds,
    sourceArtifactIds,
    soilMetrics,
    vegetationMetrics,
    terrainMetrics,
    dataQuality: {
      sourcesAvailable: availableSourcesCount,
      sourcesExpected: 3,
      hasSoilModelledData: Boolean(latestSoilObs),
      hasSentinel2Indices: Boolean(s2Indices && latestS2Obs),
      hasDemTerrain: Boolean(demStats && latestDemObs),
    },
    limitations,
    processingVersion: INTELLIGENCE_PROCESSING_VERSION,
    generatedAt: new Date(),
  });

  await updateFarmSnapshotPointerSafely(farm._id, created);

  return created.toObject();
}

export async function updateFarmSnapshotPointerSafely(farmId, candidateSnapshot) {
  const farmDoc = await Farm.findById(farmId)
    .populate('currentIntelligenceSnapshotId', 'boundaryVersion snapshotVersion')
    .lean();

  if (!farmDoc) return false;

  const current = farmDoc.currentIntelligenceSnapshotId;
  if (current) {
    const isNewer =
      candidateSnapshot.boundaryVersion > current.boundaryVersion ||
      (candidateSnapshot.boundaryVersion === current.boundaryVersion &&
        candidateSnapshot.snapshotVersion > current.snapshotVersion);
    if (!isNewer) {
      return false;
    }
  }

  const filter = current
    ? { _id: farmId, currentIntelligenceSnapshotId: current._id }
    : { _id: farmId, currentIntelligenceSnapshotId: null };

  const res = await Farm.updateOne(filter, {
    $set: { currentIntelligenceSnapshotId: candidateSnapshot._id },
  });

  return res.modifiedCount === 1;
}

export async function getCurrentIntelligenceSnapshot(farmId, ownerId) {
  const farm = await verifyFarmOwnership(farmId, ownerId);
  if (!farm.currentIntelligenceSnapshotId) {
    throw new ApiError(
      404,
      'No Shared Farm Intelligence snapshot has been generated for this farm yet',
      'INTELLIGENCE_SNAPSHOT_NOT_FOUND'
    );
  }
  const snapshot = await FarmIntelligenceSnapshot.findById(
    farm.currentIntelligenceSnapshotId
  ).lean();
  if (!snapshot) {
    throw new ApiError(404, 'Intelligence snapshot not found', 'INTELLIGENCE_SNAPSHOT_NOT_FOUND');
  }
  return snapshot;
}

export async function listIntelligenceSnapshots(farmId, ownerId) {
  await verifyFarmOwnership(farmId, ownerId);
  return FarmIntelligenceSnapshot.find({ farmId })
    .sort({ generatedAt: -1, snapshotVersion: -1 })
    .lean();
}
