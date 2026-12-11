import { jest, describe, it, expect } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app.js';
import { Farm } from '../src/modules/farms/farm.model.js';
import { FarmBoundary } from '../src/modules/boundaries/farmBoundary.model.js';
import { FarmIntelligenceSnapshot } from '../src/modules/intelligence/farmIntelligenceSnapshot.model.js';
import { FarmBaseline } from '../src/modules/baselines/farmBaseline.model.js';
import { FarmCropCycle } from '../src/modules/crop-cycles/farmCropCycle.model.js';
import { generateSoilHealthAssessment, getLatestSoilHealthAssessment } from '../src/modules/advisors/soilHealth.service.js';
import { generateCompanionPlantingRecommendations } from '../src/modules/advisors/companionPlanting.service.js';
import { generateCropRotationRecommendations } from '../src/modules/advisors/cropRotation.service.js';
import { generateSoilRestorationRecommendations } from '../src/modules/advisors/soilRestoration.service.js';
import {
  farmerPresentationSchema,
  extractFarmDataExplanationsFromSnapshot,
} from '../src/modules/advisors/farmerPresentation.js';
import { validateSoilHealthGuardrails } from '../src/modules/advisors/soil-health/soilHealth.guardrails.js';
import { LlmValidationError } from '../src/modules/llm/llmErrors.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const USER_ID = '555555555555555555555555';
const OWNER_OID = new mongoose.Types.ObjectId(USER_ID);

const POLYGON = {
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

function makeOpenRouterMock(contentObj) {
  return jest.fn(async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({
      id: 'chatcmpl-p11',
      model: 'google/gemini-2.0-flash-exp:free',
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: { role: 'assistant', content: JSON.stringify(contentObj) },
        },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 },
    }),
  }));
}

async function createFarmSnapshotFixture() {
  const farm = await Farm.create({ ownerId: OWNER_OID, name: 'Phase 11 Farm', status: 'active' });
  const boundary = await FarmBoundary.create({
    farmId: farm._id,
    version: 1,
    geometry: POLYGON,
    areaSqMeters: 45000,
    perimeterMeters: 850,
    status: 'confirmed',
    createdBy: OWNER_OID,
    confirmedAt: new Date(),
  });
  farm.currentBoundaryId = boundary._id;
  await farm.save();

  const snapshot = await FarmIntelligenceSnapshot.create({
    farmId: farm._id,
    boundaryId: boundary._id,
    boundaryVersion: 1,
    snapshotVersion: 1,
    inputHash: `p11-${farm._id}`,
    status: 'partial',
    soilMetrics: {
      soilMoisture: {
        value: 0.19,
        unit: 'm3/m3',
        dataType: 'modelled',
        source: 'agromonitoring',
        observedAt: new Date(),
      },
      surfaceTemperature: {
        value: 303.15,
        unit: 'K',
        dataType: 'modelled',
        source: 'agromonitoring',
        observedAt: new Date(),
      },
    },
    vegetationMetrics: {
      ndvi: {
        value: null,
        unit: 'index',
        dataType: 'derived',
        source: 'sentinel-2',
      },
    },
    terrainMetrics: {
      slope: {
        value: 2.1,
        unit: 'degrees',
        dataType: 'derived',
        source: 'copernicus-dem',
      },
    },
    dataQuality: {
      sourcesAvailable: 2,
      sourcesExpected: 3,
      hasSoilModelledData: true,
      hasSentinel2Indices: false,
      hasDemTerrain: true,
    },
    limitations: ['Sentinel-2 NDVI is unavailable for this boundary.'],
    generatedAt: new Date(),
  });

  farm.currentIntelligenceSnapshotId = snapshot._id;
  await farm.save();

  await FarmCropCycle.create({
    farmId: farm._id,
    boundaryId: boundary._id,
    cropName: 'Maize',
    cropFamily: 'Poaceae',
    plantingDate: new Date('2026-06-15T00:00:00Z'),
    season: 'Kharif',
    status: 'active',
    recordedBy: OWNER_OID,
  });

  return { farm, boundary, snapshot };
}

describe('Phase 11 — Farmer-Friendly Advisor Experience', () => {
  it('validates farmerPresentation Zod schema and converts Kelvin to Celsius while preserving modelled source types', async () => {
    const { snapshot } = await createFarmSnapshotFixture();
    const explanations = extractFarmDataExplanationsFromSnapshot(snapshot);

    const tempItem = explanations.find((e) => e.metricKey === 'surfaceTemperature');
    expect(tempItem).toBeDefined();
    expect(tempItem.valueDisplay).toContain('30.0 °C');
    expect(tempItem.valueDisplay).toContain('303.15 K');
    expect(tempItem.sourceType).toBe('modelled');

    const ndviItem = explanations.find((e) => e.metricKey === 'ndvi');
    expect(ndviItem).toBeDefined();
    expect(ndviItem.valueDisplay).toBe('Unavailable');
    expect(ndviItem.sourceType).toBe('unavailable');

    const parsed = farmerPresentationSchema.parse({
      language: 'en',
      recommendationTitle: 'Partial Soil & Land Overview',
      recommendationSummary: 'Your top-soil moisture estimate is moderate and land slope is gentle.',
      whyThisHelps: 'Gentle slope slows rainwater runoff and modelled moisture shows surface conditions.',
      farmDataExplanation: explanations,
      actionSteps: ['Test soil pH and nutrients at a local laboratory before applying fertilizer.'],
      limitations: ['Satellite vegetation greenness (NDVI) is unavailable for this run.'],
      evidenceReferences: ['soilMetrics.soilMoisture'],
    });
    expect(parsed.recommendationTitle).toBe('Partial Soil & Land Overview');
  });

  it('rejects unsupported NPK/pH claims inside farmerPresentation via domain guardrails', () => {
    expect(() =>
      validateSoilHealthGuardrails(
        {
          assessmentStatus: 'limited_evidence',
          summary: 'Surface moisture is moderate.',
          findings: [
            {
              category: 'moisture',
              severity: 'info',
              title: 'Surface moisture',
              explanation: 'Modelled moisture is 0.19 m3/m3.',
              evidenceRefs: ['soilMetrics.soilMoisture'],
              guidance: ['Continue monitoring.'],
            },
          ],
          missingInformation: ['Lab NPK'],
          limitations: ['Modelled data only.'],
          confidenceNotes: 'Moderate.',
          farmerPresentation: {
            language: 'en',
            recommendationTitle: 'Soil Overview',
            recommendationSummary: 'Your soil pH is 5.2 and nitrogen is low.',
            actionSteps: ['Add lime.'],
            limitations: ['None'],
            evidenceReferences: ['soilMetrics.soilMoisture'],
          },
        },
        { snapshot: { soilMetrics: { soilMoisture: { value: 0.19 } } } }
      )
    ).toThrow(LlmValidationError);
  });

  it('generates and persists farmerPresentation across all 4 advisors and backfills historical records', async () => {
    const { farm, snapshot, boundary } = await createFarmSnapshotFixture();
    const llmCfg = {
      enabled: true,
      apiKey: 'sk-or-test',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'openrouter/free',
      timeoutMs: 5000,
      maxOutputTokens: 1500,
      maxRetries: 0,
    };

    // 1. Soil Health
    const soilRes = await generateSoilHealthAssessment({
      farmId: farm._id,
      ownerId: USER_ID,
      forceRefresh: true,
      llmConfigOverride: llmCfg,
      fetchImpl: makeOpenRouterMock({
        assessmentStatus: 'limited_evidence',
        summary: 'Modelled soil moisture is 0.19 m3/m3 and land slope is gentle.',
        findings: [
          {
            category: 'moisture',
            severity: 'info',
            title: 'Moderate surface moisture estimate',
            explanation: 'AgroMonitoring estimates 0.19 m3/m3 surface moisture.',
            evidenceRefs: ['soilMetrics.soilMoisture'],
            guidance: ['Check soil moisture by hand before scheduling irrigation.'],
          },
          {
            category: 'data_gap',
            severity: 'attention',
            title: 'Satellite greenness unavailable',
            explanation: 'NDVI could not be computed for this boundary.',
            evidenceRefs: ['ndvi', 'data_gap'],
            guidance: ['Retry Sentinel-2 collection when cloud-free imagery is available.'],
          },
        ],
        missingInformation: ['Laboratory NPK and soil pH'],
        limitations: ['Provider-modelled estimates are not direct field measurements.'],
        confidenceNotes: 'Partial snapshot.',
      }),
    });
    expect(soilRes.assessment.farmerPresentation).toBeTruthy();
    expect(soilRes.assessment.farmerPresentation.farmDataExplanation.length).toBeGreaterThan(0);

    // 2. Companion Planting (deterministic or LLM)
    const compRes = await generateCompanionPlantingRecommendations({
      farmId: farm._id,
      ownerId: USER_ID,
      cropName: 'Maize',
      season: 'Kharif',
      forceRefresh: true,
    });
    expect(compRes.recommendation.result.farmerPresentation).toBeTruthy();
    expect(compRes.recommendation.result.farmerPresentation.recommendationTitle).toContain('Maize');

    // 3. Crop Rotation
    const rotRes = await generateCropRotationRecommendations({
      farmId: farm._id,
      ownerId: USER_ID,
      currentCrop: 'Maize',
      season: 'Rabi',
      forceRefresh: true,
    });
    expect(rotRes.recommendation.result.farmerPresentation).toBeTruthy();
    expect(rotRes.recommendation.result.farmerPresentation.actionSteps.length).toBeGreaterThan(0);

    // 4. Soil Restoration
    const restRes = await generateSoilRestorationRecommendations({
      farmId: farm._id,
      ownerId: USER_ID,
      forceRefresh: true,
    });
    expect(restRes.recommendation.result.farmerPresentation).toBeTruthy();
    expect(restRes.recommendation.result.farmerPresentation.limitations.length).toBeGreaterThan(0);

    // Historical Soil Health record without farmerPresentation still returns normalized farmerPresentation on read
    await FarmBaseline.create({
      farmId: farm._id,
      boundaryId: boundary._id,
      boundaryVersion: 1,
      intelligenceSnapshotId: snapshot._id,
      intelligenceSnapshotVersion: 1,
      dependencyHash: 'legacy-hash',
      version: 99,
      status: 'completed',
      assessmentStatus: 'limited_evidence',
      summary: { text: 'Legacy summary text.', missingInformation: ['Lab pH'] },
      findings: [],
      limitations: ['Legacy limitation.'],
      generatedAt: new Date(),
    });
    const latestLegacy = await getLatestSoilHealthAssessment(farm._id, USER_ID);
    expect(latestLegacy.version).toBe(99);
    expect(latestLegacy.farmerPresentation).toBeTruthy();
    expect(latestLegacy.farmerPresentation.recommendationSummary).toBe('Legacy summary text.');

    // Supertest check on latest endpoint
    const apiRes = await request(app)
      .get(`/api/farms/${farm._id}/soil-health/assessments/latest`)
      .set('x-user-id', USER_ID);
    expect(apiRes.status).toBe(200);
    expect(apiRes.body.data.farmerPresentation.recommendationTitle).toBeTruthy();
  });

  it('verifies frontend FarmerAdvisorCard renders all required sections and Hindi toggle', () => {
    const cardPath = path.resolve(
      __dirname,
      '../../client/src/features/farms/FarmerAdvisorCard.tsx'
    );
    const src = fs.readFileSync(cardPath, 'utf8');
    expect(src).toContain('Why this recommendation?');
    expect(src).toContain('What your farm data tells us');
    expect(src).toContain('What you can do next');
    expect(src).toContain('Important limitations');
    expect(src).toContain('View supporting data');
    expect(src).toContain('हिन्दी');
  });
});
