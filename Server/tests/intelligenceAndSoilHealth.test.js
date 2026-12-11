import { jest, describe, it, expect } from '@jest/globals';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { Farm } from '../src/modules/farms/farm.model.js';
import { FarmBoundary } from '../src/modules/boundaries/farmBoundary.model.js';
import { FarmObservation } from '../src/modules/observations/farmObservation.model.js';
import { RasterArtifact } from '../src/modules/artifacts/rasterArtifact.model.js';
import { FarmIntelligenceSnapshot } from '../src/modules/intelligence/farmIntelligenceSnapshot.model.js';
import {
  generateIntelligenceSnapshot,
  updateFarmSnapshotPointerSafely,
} from '../src/modules/intelligence/intelligence.service.js';
import {
  generateSoilHealthAssessment,
} from '../src/modules/advisors/soilHealth.service.js';

const USER_ID = '111111111111111111111111';
const OWNER_OID = new mongoose.Types.ObjectId(USER_ID);

const SAMPLE_GEOMETRY = {
  type: 'Polygon',
  coordinates: [
    [
      [72.571, 23.022],
      [72.573, 23.022],
      [72.573, 23.024],
      [72.571, 23.024],
      [72.571, 23.022],
    ],
  ],
};

async function createConfirmedFarm() {
  const farm = await Farm.create({
    ownerId: OWNER_OID,
    name: 'Intelligence Test Farm',
    status: 'active',
  });
  const boundary = await FarmBoundary.create({
    farmId: farm._id,
    version: 1,
    geometry: SAMPLE_GEOMETRY,
    areaSqMeters: 45000,
    perimeterMeters: 850,
    status: 'confirmed',
    createdBy: OWNER_OID,
    confirmedAt: new Date(),
  });
  farm.currentBoundaryId = boundary._id;
  await farm.save();
  return { farm: farm.toObject(), boundary: boundary.toObject() };
}

async function seedAllThreeSources(farmId, boundaryId) {
  const s2Artifact = await RasterArtifact.create({
    farmId,
    boundaryId,
    source: 'sentinel-2',
    artifactType: 'sentinel2_l2a_bands',
    objectKey: `farms/${farmId}/boundaries/${boundaryId}/runs/r1/sentinel-2/sentinel2_l2a_bands/v1/s2.tif`,
    contentType: 'image/tiff',
    sizeBytes: 10240,
    checksumSha256: 'a'.repeat(64),
    status: 'VERIFIED',
  });
  const demArtifact = await RasterArtifact.create({
    farmId,
    boundaryId,
    source: 'copernicus-dem',
    artifactType: 'copernicus_dem',
    objectKey: `farms/${farmId}/boundaries/${boundaryId}/runs/r1/copernicus-dem/copernicus_dem/v1/dem.tif`,
    contentType: 'image/tiff',
    sizeBytes: 8192,
    checksumSha256: 'b'.repeat(64),
    status: 'VERIFIED',
  });

  await FarmObservation.create([
    {
      farmId,
      boundaryId,
      boundaryVersion: 1,
      deduplicationKey: `agro:${boundaryId}:1`,
      source: 'agromonitoring',
      observationType: 'soil_conditions',
      observedAt: new Date('2026-12-01T00:00:00Z'),
      data: {
        soilMoistureM3M3: 0.12,
        surfaceTempKelvin: 303.15,
        soilTemp10cmKelvin: 299.15,
        methodology: 'provider_modeled',
      },
    },
    {
      farmId,
      boundaryId,
      boundaryVersion: 1,
      deduplicationKey: `s2:${boundaryId}:1`,
      source: 'sentinel-2',
      observationType: 'sentinel2_l2a_bands',
      observedAt: new Date('2026-12-01T05:30:00Z'),
      data: { sceneId: 'S2_SCENE_1', cloudCoverPercent: 6.2 },
      artifactIds: [s2Artifact._id],
    },
    {
      farmId,
      boundaryId,
      boundaryVersion: 1,
      deduplicationKey: `dem:${boundaryId}:1`,
      source: 'copernicus-dem',
      observationType: 'copernicus_dem_elevation',
      observedAt: new Date('2026-12-01T06:00:00Z'),
      data: { datasetVersion: 'COPERNICUS_30', resolutionMeters: 30 },
      artifactIds: [demArtifact._id],
    },
  ]);
}

const MOCK_RASTER_CLIENT = {
  analyzeRasters: jest.fn(async () => ({
    data: {
      sentinel2: {
        validPixelRatio: 0.95,
        indices: {
          ndvi: { status: 'ok', mean: 0.48 },
          savi: { status: 'ok', mean: 0.42 },
          bsi: { status: 'ok', mean: 0.14 },
          ndmi: { status: 'ok', mean: 0.21 },
        },
      },
      dem: {
        elevationMeters: { status: 'ok', mean: 112.4, min: 108.0, max: 118.0 },
        slopeDegrees: { status: 'ok', mean: 4.5, max: 7.2 },
        meanAspectDegrees: 135.0,
      },
    },
  })),
};

describe('Phase 5 — Shared Farm Intelligence & Soil Health Advisor', () => {
  it('1. Generates versioned Shared Farm Intelligence snapshot with provenance and idempotency', async () => {
    const { farm, boundary } = await createConfirmedFarm();
    await seedAllThreeSources(farm._id, boundary._id);

    const snap1 = await generateIntelligenceSnapshot({
      farmId: farm._id,
      ownerId: OWNER_OID,
      requestId: 'req-intel-1',
      rasterClient: MOCK_RASTER_CLIENT,
    });

    expect(snap1.snapshotVersion).toBe(1);
    expect(snap1.status).toBe('complete');
    expect(snap1.soilMetrics.soilMoisture.dataType).toBe('modelled');
    expect(snap1.vegetationMetrics.ndvi.dataType).toBe('derived');
    expect(snap1.terrainMetrics.elevation.dataType).toBe('derived');
    expect(snap1.terrainMetrics.elevation.spatialResolution).toBe('30m');

    // Idempotent retry with same inputs returns v1 without creating duplicate
    const snapRetry = await generateIntelligenceSnapshot({
      farmId: farm._id,
      ownerId: OWNER_OID,
      requestId: 'req-intel-2',
      rasterClient: MOCK_RASTER_CLIENT,
    });
    expect(String(snapRetry._id)).toBe(String(snap1._id));

    const updatedFarm = await Farm.findById(farm._id).lean();
    expect(String(updatedFarm.currentIntelligenceSnapshotId)).toBe(String(snap1._id));
  });

  it('2. Produces partial and insufficient_data snapshots honestly when sources are missing', async () => {
    const { farm, boundary } = await createConfirmedFarm();

    // No sources at all -> insufficient_data
    const emptySnap = await generateIntelligenceSnapshot({
      farmId: farm._id,
      ownerId: OWNER_OID,
      rasterClient: MOCK_RASTER_CLIENT,
    });
    expect(emptySnap.status).toBe('insufficient_data');
    expect(emptySnap.limitations.length).toBeGreaterThanOrEqual(3);

    // Add only AgroMonitoring -> partial v2
    await FarmObservation.create({
      farmId: farm._id,
      boundaryId: boundary._id,
      boundaryVersion: 1,
      deduplicationKey: `agro:${boundary._id}:partial`,
      source: 'agromonitoring',
      observationType: 'soil_conditions',
      observedAt: new Date(),
      data: { soilMoistureM3M3: 0.25, surfaceTempKelvin: 300, soilTemp10cmKelvin: 297 },
    });

    const partialSnap = await generateIntelligenceSnapshot({
      farmId: farm._id,
      ownerId: OWNER_OID,
      rasterClient: MOCK_RASTER_CLIENT,
    });
    expect(partialSnap.snapshotVersion).toBe(2);
    expect(partialSnap.status).toBe('partial');
  });

  it('3. Generates Soil Health assessment, caches by dependencyHash, supports forceRefresh, and preserves history', async () => {
    const { farm, boundary } = await createConfirmedFarm();
    await seedAllThreeSources(farm._id, boundary._id);

    await generateIntelligenceSnapshot({
      farmId: farm._id,
      ownerId: OWNER_OID,
      rasterClient: MOCK_RASTER_CLIENT,
    });

    // First generation -> cached: false, v1
    const first = await generateSoilHealthAssessment({
      farmId: farm._id,
      ownerId: OWNER_OID,
    });
    expect(first.cached).toBe(false);
    expect(first.assessment.version).toBe(1);
    expect(first.assessment.assessmentStatus).toBe('indicators_requiring_attention');
    expect(first.assessment.metrics.moistureIndicator).toBe('low');
    expect(first.assessment.metrics.bareSoilExposure).toBe('elevated');

    // Second call with unchanged dependencies -> cached: true
    const second = await generateSoilHealthAssessment({
      farmId: farm._id,
      ownerId: OWNER_OID,
    });
    expect(second.cached).toBe(true);
    expect(String(second.assessment._id)).toBe(String(first.assessment._id));

    // Concurrent calls share execution and do not create duplicates
    const [c1, c2] = await Promise.all([
      generateSoilHealthAssessment({ farmId: farm._id, ownerId: OWNER_OID, forceRefresh: true }),
      generateSoilHealthAssessment({ farmId: farm._id, ownerId: OWNER_OID, forceRefresh: true }),
    ]);
    expect(String(c1.assessment._id)).toBe(String(c2.assessment._id));
    expect(c1.assessment.version).toBe(2);

    // Older v1 assessment preserved in history
    const listRes = await request(app)
      .get(`/api/farms/${farm._id}/soil-health/assessments`)
      .set('x-user-id', USER_ID);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(2);
  });

  it('4. Rejects mocked LLM interpretation containing unsupported soil chemistry/fertility claims', async () => {
    const { farm, boundary } = await createConfirmedFarm();
    await seedAllThreeSources(farm._id, boundary._id);

    await generateIntelligenceSnapshot({
      farmId: farm._id,
      ownerId: OWNER_OID,
      rasterClient: MOCK_RASTER_CLIENT,
    });

    const badLlmInterpreter = async () => ({
      summary: 'Soil pH is 5.2 with severe nitrogen deficiency and low organic carbon.',
      findings: [
        {
          category: 'soil_moisture',
          title: 'NPK Deficiency Detected',
          observation: 'Satellite indicates low NPK.',
          rationale: 'Unsupported claim.',
          guidance: 'Apply urea.',
          confidence: 'moderate',
          evidenceKeys: ['vegetationMetrics.ndvi'],
        },
      ],
      missingInformation: [],
      limitations: [],
    });

    await expect(
      generateSoilHealthAssessment({
        farmId: farm._id,
        ownerId: OWNER_OID,
        interpreter: badLlmInterpreter,
      })
    ).rejects.toMatchObject({ statusCode: 502, code: 'UNSUPPORTED_ADVISOR_CLAIM' });
  });

  it('5. API endpoints return explicit 404/409 when intelligence or assessments are missing', async () => {
    const { farm } = await createConfirmedFarm();

    const curIntel = await request(app)
      .get(`/api/farms/${farm._id}/intelligence/current`)
      .set('x-user-id', USER_ID);
    expect(curIntel.status).toBe(404);
    expect(curIntel.body.error.code).toBe('INTELLIGENCE_SNAPSHOT_NOT_FOUND');

    const createAssess = await request(app)
      .post(`/api/farms/${farm._id}/soil-health/assessments`)
      .set('x-user-id', USER_ID)
      .send({});
    expect(createAssess.status).toBe(409);
    expect(createAssess.body.error.code).toBe('INTELLIGENCE_SNAPSHOT_REQUIRED');

    const latestAssess = await request(app)
      .get(`/api/farms/${farm._id}/soil-health/assessments/latest`)
      .set('x-user-id', USER_ID);
    expect(latestAssess.status).toBe(404);
  });

  it('6. Distinguishes Sentinel-2 10m (NDVI/SAVI) vs 20m (NDMI/BSI) effective resolution and converts Kelvin to Celsius', async () => {
    const { farm, boundary } = await createConfirmedFarm();
    await seedAllThreeSources(farm._id, boundary._id);

    const snap = await generateIntelligenceSnapshot({
      farmId: farm._id,
      ownerId: OWNER_OID,
      rasterClient: MOCK_RASTER_CLIENT,
    });

    expect(snap.vegetationMetrics.ndvi.spatialResolution).toBe('10m');
    expect(snap.vegetationMetrics.ndvi.quality.effectiveResolution).toBe('10m');
    expect(snap.vegetationMetrics.savi.spatialResolution).toBe('10m');
    expect(snap.vegetationMetrics.ndmi.spatialResolution).toBe('20m');
    expect(snap.vegetationMetrics.ndmi.quality.effectiveResolution).toBe('20m');
    expect(snap.vegetationMetrics.ndmi.quality.outputGridResolution).toBe('10m');
    expect(snap.vegetationMetrics.ndmi.quality.nativeBandResolutions.B11).toBe('20m');
    expect(snap.vegetationMetrics.bsi.spatialResolution).toBe('20m');
    expect(snap.vegetationMetrics.bsi.quality.effectiveResolution).toBe('20m');

    // Canonical Kelvin storage preserved in snapshot; Celsius converted in Soil Health metrics
    expect(snap.soilMetrics.surfaceTemperature.unit).toBe('kelvin');
    expect(snap.soilMetrics.surfaceTemperature.value).toBe(303.15);

    const { assessment } = await generateSoilHealthAssessment({
      farmId: farm._id,
      ownerId: OWNER_OID,
    });
    expect(assessment.metrics.surfaceTempCelsius).toBe(30);
    expect(assessment.metrics.soilTemp10cmCelsius).toBe(26);
  });

  it('7. Rejects Soil Health findings referencing missing or null snapshot evidence', async () => {
    const { farm, boundary } = await createConfirmedFarm();
    await FarmObservation.create({
      farmId: farm._id,
      boundaryId: boundary._id,
      boundaryVersion: 1,
      deduplicationKey: `agro:${boundary._id}:only`,
      source: 'agromonitoring',
      observationType: 'soil_conditions',
      observedAt: new Date(),
      data: { soilMoistureM3M3: 0.22, surfaceTempKelvin: 300, soilTemp10cmKelvin: 297 },
    });

    await generateIntelligenceSnapshot({
      farmId: farm._id,
      ownerId: OWNER_OID,
      rasterClient: MOCK_RASTER_CLIENT,
    });

    const fabricatedEvidenceInterpreter = async () => ({
      summary: 'Vegetation cover looks strong across the plot.',
      findings: [
        {
          category: 'vegetation_cover',
          title: 'High NDVI Claim',
          observation: 'NDVI is 0.75.',
          rationale: 'Fabricated vegetation finding.',
          guidance: 'Continue monitoring.',
          confidence: 'moderate',
          evidenceKeys: ['vegetationMetrics.ndvi'], // Not present in partial snapshot!
        },
      ],
      missingInformation: [],
      limitations: [],
    });

    await expect(
      generateSoilHealthAssessment({
        farmId: farm._id,
        ownerId: OWNER_OID,
        interpreter: fabricatedEvidenceInterpreter,
      })
    ).rejects.toMatchObject({ statusCode: 502, code: 'INVALID_ADVISOR_EVIDENCE_REFERENCE' });
  });

  it('8. Prevents an older snapshot job from regressing Farm.currentIntelligenceSnapshotId', async () => {
    const { farm, boundary } = await createConfirmedFarm();

    const snapV1 = await FarmIntelligenceSnapshot.create({
      farmId: farm._id,
      boundaryId: boundary._id,
      boundaryVersion: 1,
      snapshotVersion: 1,
      inputHash: 'hash-v1',
      status: 'partial',
      processingVersion: 'intel-v1.0',
      generatedAt: new Date(),
    });
    const snapV2 = await FarmIntelligenceSnapshot.create({
      farmId: farm._id,
      boundaryId: boundary._id,
      boundaryVersion: 1,
      snapshotVersion: 2,
      inputHash: 'hash-v2',
      status: 'complete',
      processingVersion: 'intel-v1.0',
      generatedAt: new Date(),
    });

    // Newer snapshot v2 finishes first
    const updatedNewer = await updateFarmSnapshotPointerSafely(farm._id, snapV2);
    expect(updatedNewer).toBe(true);

    // Older snapshot v1 finishes late -> must NOT regress pointer
    const updatedOlder = await updateFarmSnapshotPointerSafely(farm._id, snapV1);
    expect(updatedOlder).toBe(false);

    const farmCheck = await Farm.findById(farm._id).lean();
    expect(String(farmCheck.currentIntelligenceSnapshotId)).toBe(String(snapV2._id));
  });
});
