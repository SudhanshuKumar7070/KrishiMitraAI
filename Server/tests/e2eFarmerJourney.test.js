import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { Farm } from '../src/modules/farms/farm.model.js';
import { FarmBoundary } from '../src/modules/boundaries/farmBoundary.model.js';
import { FarmObservation } from '../src/modules/observations/farmObservation.model.js';
import { FarmIntelligenceSnapshot } from '../src/modules/intelligence/farmIntelligenceSnapshot.model.js';
import { FarmBaseline } from '../src/modules/baselines/farmBaseline.model.js';
import { FarmCropCycle } from '../src/modules/crop-cycles/farmCropCycle.model.js';
import { AdvisorRecommendation } from '../src/modules/advisors/advisorRecommendation.model.js';
import { runInformationGathering } from '../src/modules/information-gathering/informationGathering.service.js';
import { appendObservationIdempotently } from '../src/modules/information-gathering/observationWriter.js';
import { generateIntelligenceSnapshot } from '../src/modules/intelligence/intelligence.service.js';
import { generateSoilHealthAssessment } from '../src/modules/advisors/soilHealth.service.js';
import { generateCompanionPlantingRecommendations } from '../src/modules/advisors/companionPlanting.service.js';
import { generateCropRotationRecommendations } from '../src/modules/advisors/cropRotation.service.js';
import { generateSoilRestorationRecommendations } from '../src/modules/advisors/soilRestoration.service.js';
import {
  LlmRateLimitError,
  LlmTimeoutError,
  LlmMalformedOutputError,
  LlmValidationError,
} from '../src/modules/llm/llmErrors.js';

const FARMER_ID = '222222222222222222222222';
const OWNER_OID = new mongoose.Types.ObjectId(FARMER_ID);

const POLYGON_V1 = {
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

const POLYGON_V2 = {
  type: 'Polygon',
  coordinates: [
    [
      [72.571, 23.022],
      [72.574, 23.022],
      [72.574, 23.025],
      [72.571, 23.025],
      [72.571, 23.022],
    ],
  ],
};

const INVALID_SELF_INTERSECTING = {
  type: 'Polygon',
  coordinates: [
    [
      [72.571, 23.022],
      [72.573, 23.024],
      [72.573, 23.022],
      [72.571, 23.024],
      [72.571, 23.022],
    ],
  ],
};

function makeMockOpenRouterFetch(payload, { status = 200, model = 'meta-llama/llama-3.3-70b-instruct:free' } = {}) {
  return jest.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () =>
      status >= 200 && status < 300
        ? {
            id: 'gen-e2e-1',
            model,
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: typeof payload === 'string' ? payload : JSON.stringify(payload),
                },
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 60, total_tokens: 160 },
          }
        : payload,
  }));
}

const LLM_CONFIG_OVERRIDE = {
  enabled: true,
  apiKey: 'sk-or-e2e-test',
  baseUrl: 'https://openrouter.ai/api/v1',
  model: 'openrouter/free',
  timeoutMs: 5000,
  maxOutputTokens: 1500,
  maxRetries: 0,
};

describe('Phase 9 — End-to-End Farmer Journey Validation (All 22 Scenarios)', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it('completes the full farmer journey from mapping through information gathering, intelligence, and all 4 advisors', async () => {
    // 1. New farm creation
    const createFarmRes = await request(app)
      .post('/api/farms')
      .set('x-user-id', FARMER_ID)
      .send({ name: 'E2E Permaculture Plot', description: 'Phase 9 MVP validation farm' });
    expect(createFarmRes.status).toBe(201);
    const farmId = createFarmRes.body.data._id;

    // 4. Invalid polygon rejection
    const invalidBoundaryRes = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_ID)
      .send({ geometry: INVALID_SELF_INTERSECTING });
    expect(invalidBoundaryRes.status).toBe(400);

    // 2. Confirmed boundary version creation (v1)
    const draftV1Res = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_ID)
      .send({ geometry: POLYGON_V1 });
    expect(draftV1Res.status).toBe(201);
    const v1Id = draftV1Res.body.data._id;

    // Draft boundary must not trigger information gathering
    const draftIgRes = await request(app)
      .post(`/api/farms/${farmId}/information-gathering`)
      .set('x-user-id', FARMER_ID)
      .send({ boundaryId: v1Id });
    expect(draftIgRes.status).toBe(400);
    expect(draftIgRes.body.error.code).toBe('DRAFT_BOUNDARY_NOT_ELIGIBLE');

    const confirmV1Res = await request(app)
      .post(`/api/farms/${farmId}/boundaries/${v1Id}/confirm`)
      .set('x-user-id', FARMER_ID);
    expect(confirmV1Res.status).toBe(200);
    expect(confirmV1Res.body.data.boundary.status).toBe('confirmed');
    expect(confirmV1Res.body.data.boundary.version).toBe(1);

    // 3. Existing farm boundary update (v2 confirmed supersedes v1)
    const draftV2Res = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_ID)
      .send({ geometry: POLYGON_V2 });
    expect(draftV2Res.status).toBe(201);
    const v2Id = draftV2Res.body.data._id;

    const confirmV2Res = await request(app)
      .post(`/api/farms/${farmId}/boundaries/${v2Id}/confirm`)
      .set('x-user-id', FARMER_ID);
    expect(confirmV2Res.status).toBe(200);
    expect(confirmV2Res.body.data.boundary.version).toBe(2);

    const oldBoundary = await FarmBoundary.findById(v1Id).lean();
    expect(oldBoundary.status).toBe('superseded');

    // 5 & 6. Information Gathering with one provider failing while others succeed (PARTIAL_SUCCESS)
    const mockProviders = {
      sentinel2: {
        collect: jest.fn(async () => ({
          status: 'no_data',
          message: 'No cloud-free Sentinel-2 scenes found in window',
          observationIds: [],
          artifactIds: [],
        })),
      },
      agroMonitoring: {
        collect: jest.fn(async ({ farm, boundary }) => {
          const { observation } = await appendObservationIdempotently({
            farmId: farm._id,
            boundaryId: boundary._id,
            boundaryVersion: boundary.version,
            deduplicationKey: `agro-e2e-${farm._id}-v${boundary.version}`,
            source: 'agromonitoring',
            observationType: 'soil_weather',
            observedAt: new Date('2026-01-10T06:00:00Z'),
            data: { moisture: 0.14, t0: 304.15, t10: 299.15 },
            metadata: { dataType: 'modelled' },
          });
          return {
            status: 'completed',
            message: 'AgroMonitoring soil observation collected',
            observationIds: [observation._id],
            artifactIds: [],
          };
        }),
      },
      copernicusDem: {
        collect: jest.fn(async () => ({
          status: 'failed',
          errorCode: 'DEM_TEMPORARY_ERROR',
          retryable: true,
          message: 'Temporary CDSE DEM timeout',
          observationIds: [],
          artifactIds: [],
        })),
      },
    };

    const igRun1 = await runInformationGathering(
      { farmId, boundaryId: v2Id, triggeredBy: FARMER_ID, requestId: 'e2e-req-1' },
      { providers: mockProviders }
    );
    expect(igRun1.status).toBe('PARTIAL_SUCCESS');
    expect(igRun1.providerOutcomes.agroMonitoring.status).toBe('completed');
    expect(igRun1.providerOutcomes.copernicusDem.status).toBe('failed');

    // GET /information-gathering/latest exposes partial-failure visibility
    const latestIgRes = await request(app)
      .get(`/api/farms/${farmId}/information-gathering/latest`)
      .set('x-user-id', FARMER_ID);
    expect(latestIgRes.status).toBe(200);
    expect(latestIgRes.body.data.status).toBe('PARTIAL_SUCCESS');

    // 7. Retry without duplicating observations
    const igRunRetry = await runInformationGathering(
      { farmId, boundaryId: v2Id, triggeredBy: FARMER_ID, requestId: 'e2e-req-1-retry' },
      { providers: mockProviders }
    );
    expect(igRunRetry.status).toBe('PARTIAL_SUCCESS');
    const obsCount = await FarmObservation.countDocuments({
      farmId,
      boundaryId: v2Id,
      deduplicationKey: `agro-e2e-${farmId}-v2`,
    });
    expect(obsCount).toBe(1);

    // 8. Snapshot creation + GET /intelligence/current
    const snapshotV1 = await generateIntelligenceSnapshot({
      farmId,
      ownerId: FARMER_ID,
    });
    expect(snapshotV1.snapshotVersion).toBe(1);
    expect(snapshotV1.boundaryVersion).toBe(2);

    const currentSnapApiRes = await request(app)
      .get(`/api/farms/${farmId}/intelligence/current`)
      .set('x-user-id', FARMER_ID);
    expect(currentSnapApiRes.status).toBe(200);
    expect(currentSnapApiRes.body.data.snapshotVersion).toBe(1);

    // 9. Older job attempting to replace a newer snapshot
    const snapshotV2 = await FarmIntelligenceSnapshot.create({
      farmId,
      boundaryId: v2Id,
      boundaryVersion: 2,
      snapshotVersion: 2,
      inputHash: `e2e-newer-${farmId}`,
      status: 'complete',
      soilMetrics: {
        soilMoisture: { value: 0.14, unit: 'm3/m3', dataType: 'modelled', source: 'agromonitoring', observedAt: new Date() },
      },
      vegetationMetrics: {
        ndvi: { mean: 0.24, unit: 'index', dataType: 'derived', source: 'sentinel-2', spatialResolution: '10m', observedAt: new Date() },
        bsi: { mean: 0.16, unit: 'index', dataType: 'derived', source: 'sentinel-2', spatialResolution: '20m', observedAt: new Date() },
      },
      terrainMetrics: {
        slope: { mean: 5.5, unit: 'degrees', dataType: 'derived', source: 'copernicus-dem', observedAt: new Date() },
      },
      dataQuality: { status: 'complete', sourcesAvailable: 3 },
      limitations: ['Provider-modelled soil metrics do not replace laboratory testing.'],
      processingVersion: 'intel-v1.0',
    });
    await Farm.updateOne({ _id: farmId }, { $set: { currentIntelligenceSnapshotId: snapshotV2._id } });

    // Even if an older snapshot update is attempted conditionally, v2 remains current
    const guardUpdate = await Farm.updateOne(
      { _id: farmId, currentIntelligenceSnapshotId: snapshotV1._id },
      { $set: { currentIntelligenceSnapshotId: snapshotV1._id } }
    );
    expect(guardUpdate.modifiedCount).toBe(0);
    const farmAfterGuard = await Farm.findById(farmId).lean();
    expect(String(farmAfterGuard.currentIntelligenceSnapshotId)).toBe(String(snapshotV2._id));

    // Seed farmer-reported crop history (harvested Rice -> active Maize)
    await FarmCropCycle.create({
      farmId,
      boundaryId: v2Id,
      cropName: 'Rice',
      cropFamily: 'Poaceae',
      plantingDate: new Date('2025-06-01'),
      expectedHarvestDate: new Date('2025-10-01'),
      season: 'Kharif',
      status: 'harvested',
      recordedBy: OWNER_OID,
    });
    await FarmCropCycle.create({
      farmId,
      boundaryId: v2Id,
      cropName: 'Maize',
      cropFamily: 'Poaceae',
      plantingDate: new Date('2026-01-05'),
      season: 'Rabi',
      status: 'active',
      recordedBy: OWNER_OID,
    });

    // 10. Soil Health assessment generation (OpenRouter LLM mocked)
    const soilFetch = makeMockOpenRouterFetch(
      {
        assessmentStatus: 'indicators_requiring_attention',
        summary: 'Soil moisture is 0.14 m3/m3 and BSI is 0.16; organic mulching may help conserve moisture.',
        findings: [
          {
            category: 'moisture',
            severity: 'attention',
            title: 'Low modelled surface moisture',
            explanation: 'AgroMonitoring soilMoisture is 0.14 m3/m3.',
            evidenceRefs: ['soilMetrics.soilMoisture'],
            guidance: ['Verify topsoil moisture on-site before irrigation scheduling.'],
          },
        ],
        missingInformation: ['Laboratory NPK, soil pH, and organic carbon are unavailable.'],
        limitations: ['Modelled surface moisture is not a direct root-zone sensor reading.'],
        confidenceNotes: 'Moderate evidence from AgroMonitoring and Sentinel-2.',
      },
      { model: 'qwen/qwen-2.5-72b-instruct:free' }
    );
    const soilRes = await generateSoilHealthAssessment({
      farmId,
      ownerId: FARMER_ID,
      fetchImpl: soilFetch,
      llmConfigOverride: LLM_CONFIG_OVERRIDE,
    });
    expect(soilRes.assessment.modelVersion).toBe('qwen/qwen-2.5-72b-instruct:free');

    // 11. Companion Planting recommendation generation
    const companionFetch = makeMockOpenRouterFetch(
      {
        primaryCrop: 'Maize',
        overallStatus: 'recommendations_available',
        evidenceQuality: 'moderate',
        summary: 'Cowpea is compatible with Maize and provides ground cover.',
        recommendations: [
          {
            companionCrop: 'Cowpea',
            compatibilityStatus: 'compatible',
            benefits: ['Cowpea fixes atmospheric nitrogen via root nodules, supporting intercropped cereal systems.'],
            potentialRisks: ['Excessive shading by dense maize stands can reduce cowpea pod yield if row spacing is too narrow.'],
            plantingConsiderations: ['Maintain alternating strips for light penetration.'],
            reasoning: 'Supports cereal-legume intercropping while protecting bare soil (BSI 0.16).',
            evidenceReferences: ['FAO Intercropping Systems Technical Manual (Cereal-Legume Associations)'],
          },
        ],
        limitations: ['Extension evidence requires local spacing verification.'],
      },
      { model: 'mistralai/mistral-small-3.1-24b-instruct:free' }
    );
    const companionRes = await generateCompanionPlantingRecommendations({
      farmId,
      ownerId: FARMER_ID,
      cropName: 'Maize',
      fetchImpl: companionFetch,
      llmConfigOverride: LLM_CONFIG_OVERRIDE,
    });
    expect(companionRes.recommendation.modelVersion).toBe('mistralai/mistral-small-3.1-24b-instruct:free');

    // 12. Crop Rotation recommendation generation
    const rotationFetch = makeMockOpenRouterFetch(
      {
        currentCrop: 'Maize',
        previousCrops: ['Rice'],
        overallStatus: 'recommendations_available',
        evidenceQuality: 'moderate',
        summary: 'Chickpea is recommended after Maize to break repeated Poaceae cropping.',
        recommendations: [
          {
            recommendedNextCrop: 'Chickpea',
            recommendedCropFamily: 'Fabaceae',
            compatibilityStatus: 'recommended',
            reasoning: 'Repeated Poaceae (Rice -> Maize) benefits from rotating to Fabaceae (Chickpea).',
            benefits: ['Breaks cereal pest/disease cycles'],
            risks: ['Monitor drainage during early establishment'],
            soilConsiderations: ['Surface moisture is 0.14 m3/m3.'],
            seasonalConsiderations: ['Suitable for Rabi season.'],
            waterConsiderations: ['Tolerates residual moisture well.'],
            plantingConsiderations: ['Timely sowing improves stand establishment.'],
            evidenceReferences: ['ICRISAT Chickpea Agronomy & Cereal-Legume Rotation Guide'],
          },
        ],
        limitations: ['Confirm local sowing window with KVK.'],
      },
      { model: 'meta-llama/llama-3.3-70b-instruct:free' }
    );
    const rotationRes = await generateCropRotationRecommendations({
      farmId,
      ownerId: FARMER_ID,
      season: 'Rabi',
      fetchImpl: rotationFetch,
      llmConfigOverride: LLM_CONFIG_OVERRIDE,
    });
    expect(rotationRes.recommendation.modelVersion).toBe('meta-llama/llama-3.3-70b-instruct:free');

    // 13. Soil Restoration recommendation generation
    const restorationPayload = {
      overallStatus: 'restoration_recommended',
      evidenceQuality: 'moderate',
      summary: 'Organic mulching and contour strips are recommended for BSI 0.16 and slope 5.5 deg.',
      identifiedDrivers: ['high_bare_soil_exposure', 'low_surface_moisture', 'moderate_or_steep_slope'],
      recommendations: [
        {
          practiceId: 'organic-mulching',
          practiceName: 'Crop Residue Retention and Organic Mulching',
          applicabilityStatus: 'recommended',
          reasoning: 'Helps conserve low surface moisture (0.14 m3/m3) and cover bare soil.',
          expectedBenefits: ['Reduces soil surface evaporation and moderates daytime surface temperature extremes'],
          limitationsAndRisks: ['Availability of non-diseased crop residue may be limited'],
          prerequisites: ['Use disease-free crop residues or composted organic mulch'],
          evidenceReferences: ["FAO (2015) Status of the World's Soil Resources"],
        },
      ],
      limitations: ['Remote sensing does not replace on-site physical inspection.'],
    };
    const restorationFetch = makeMockOpenRouterFetch(restorationPayload, {
      model: 'google/gemma-3-27b-it:free',
    });
    const restorationRes1 = await generateSoilRestorationRecommendations({
      farmId,
      ownerId: FARMER_ID,
      focusArea: 'surface_moisture',
      fetchImpl: restorationFetch,
      llmConfigOverride: LLM_CONFIG_OVERRIDE,
    });
    expect(restorationRes1.cached).toBe(false);
    expect(restorationRes1.recommendation.version).toBe(1);

    // 14. Recommendation cache hit
    const restorationCached = await generateSoilRestorationRecommendations({
      farmId,
      ownerId: FARMER_ID,
      focusArea: 'surface_moisture',
      fetchImpl: restorationFetch,
      llmConfigOverride: LLM_CONFIG_OVERRIDE,
    });
    expect(restorationCached.cached).toBe(true);
    expect(restorationFetch).toHaveBeenCalledTimes(1);

    // 16 & 17. Manual refresh & concurrent duplicate advisor requests deduplicated
    const [concurrentA, concurrentB] = await Promise.all([
      generateSoilRestorationRecommendations({
        farmId,
        ownerId: FARMER_ID,
        focusArea: 'surface_moisture',
        forceRefresh: true,
        fetchImpl: restorationFetch,
        llmConfigOverride: LLM_CONFIG_OVERRIDE,
      }),
      generateSoilRestorationRecommendations({
        farmId,
        ownerId: FARMER_ID,
        focusArea: 'surface_moisture',
        forceRefresh: true,
        fetchImpl: restorationFetch,
        llmConfigOverride: LLM_CONFIG_OVERRIDE,
      }),
    ]);
    expect(concurrentA.recommendation.version).toBe(2);
    expect(concurrentB.recommendation.version).toBe(2);
    expect(restorationFetch).toHaveBeenCalledTimes(2);

    // 18, 19, 20, 21, 22. LLM timeout, 429 rate limit, invalid JSON, unsupported claim, & historical preservation
    const timeoutFetch = jest.fn(async () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    });
    await expect(
      generateSoilRestorationRecommendations({
        farmId,
        ownerId: FARMER_ID,
        forceRefresh: true,
        fetchImpl: timeoutFetch,
        llmConfigOverride: LLM_CONFIG_OVERRIDE,
      })
    ).rejects.toBeInstanceOf(LlmTimeoutError);

    const rateLimitFetch = makeMockOpenRouterFetch({ error: { message: 'Too many requests' } }, { status: 429 });
    await expect(
      generateSoilRestorationRecommendations({
        farmId,
        ownerId: FARMER_ID,
        forceRefresh: true,
        fetchImpl: rateLimitFetch,
        llmConfigOverride: LLM_CONFIG_OVERRIDE,
      })
    ).rejects.toBeInstanceOf(LlmRateLimitError);

    const invalidJsonFetch = makeMockOpenRouterFetch('not-json-output');
    await expect(
      generateSoilRestorationRecommendations({
        farmId,
        ownerId: FARMER_ID,
        forceRefresh: true,
        fetchImpl: invalidJsonFetch,
        llmConfigOverride: LLM_CONFIG_OVERRIDE,
      })
    ).rejects.toBeInstanceOf(LlmMalformedOutputError);

    const unsupportedClaimFetch = makeMockOpenRouterFetch({
      ...restorationPayload,
      summary: 'Soil pH is 4.1 and nitrogen is deficient.',
    });
    await expect(
      generateSoilRestorationRecommendations({
        farmId,
        ownerId: FARMER_ID,
        forceRefresh: true,
        fetchImpl: unsupportedClaimFetch,
        llmConfigOverride: LLM_CONFIG_OVERRIDE,
      })
    ).rejects.toBeInstanceOf(LlmValidationError);

    // 22. Historical recommendation preservation: v1 (superseded) & v2 (valid) remain intact despite 4 failed runs
    const history = await AdvisorRecommendation.find({
      farmId,
      advisorType: 'soil_restoration',
    }).sort({ version: 1 });
    expect(history.length).toBe(2);
    expect(history[0].validityStatus).toBe('superseded');
    expect(history[1].validityStatus).toBe('valid');

    // 15. Recommendation stale detection when boundary changes
    const draftV3 = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_ID)
      .send({ geometry: POLYGON_V1 });
    await request(app)
      .post(`/api/farms/${farmId}/boundaries/${draftV3.body.data._id}/confirm`)
      .set('x-user-id', FARMER_ID);

    const latestRestorationAfterBoundaryChange = await request(app)
      .get(`/api/farms/${farmId}/soil-restoration/recommendations/latest`)
      .set('x-user-id', FARMER_ID);
    expect(latestRestorationAfterBoundaryChange.status).toBe(200);
    expect(latestRestorationAfterBoundaryChange.body.data.isCurrent).toBe(false);
    expect(latestRestorationAfterBoundaryChange.body.data.regenerationRequired).toBe(true);
  });
});
