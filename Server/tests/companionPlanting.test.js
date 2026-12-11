import { describe, it, expect } from '@jest/globals';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { Farm } from '../src/modules/farms/farm.model.js';
import { FarmBoundary } from '../src/modules/boundaries/farmBoundary.model.js';
import { FarmIntelligenceSnapshot } from '../src/modules/intelligence/farmIntelligenceSnapshot.model.js';
import { generateSoilHealthAssessment } from '../src/modules/advisors/soilHealth.service.js';
import {
  generateCompanionPlantingRecommendations,
  lookupCompanionRelationships,
} from '../src/modules/advisors/companionPlanting.service.js';
import { AdvisorRun } from '../src/modules/advisors/advisorRun.model.js';
import { AdvisorRecommendation } from '../src/modules/advisors/advisorRecommendation.model.js';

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

async function setupFarmWithIntelligenceAndSoil({ withSoilAssessment = true } = {}) {
  const farm = await Farm.create({
    ownerId: OWNER_OID,
    name: 'Companion Test Farm',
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

  const snapshot = await FarmIntelligenceSnapshot.create({
    farmId: farm._id,
    boundaryId: boundary._id,
    boundaryVersion: 1,
    snapshotVersion: 1,
    inputHash: `hash-${farm._id}`,
    status: 'complete',
    soilMetrics: {
      soilMoisture: { value: 0.12, unit: 'm3/m3', dataType: 'modelled', source: 'agromonitoring' },
    },
    vegetationMetrics: {
      ndvi: { value: 0.45, unit: 'index', dataType: 'derived', source: 'sentinel-2' },
      savi: { value: 0.41, unit: 'index', dataType: 'derived', source: 'sentinel-2' },
    },
    terrainMetrics: {
      slope: { value: 9.2, unit: 'degrees', dataType: 'derived', source: 'copernicus-dem' },
    },
    dataQuality: { sourcesAvailable: 3, sourcesExpected: 3 },
    limitations: [],
    processingVersion: 'intel-v1.0',
    generatedAt: new Date(),
  });
  farm.currentIntelligenceSnapshotId = snapshot._id;
  await farm.save();

  if (withSoilAssessment) {
    await generateSoilHealthAssessment({ farmId: farm._id, ownerId: OWNER_OID });
  }

  return { farm: farm.toObject(), boundary: boundary.toObject(), snapshot: snapshot.toObject() };
}

describe('Phase 6 — Crop Cycles & Companion Planting Advisor', () => {
  it('1. Creates, lists, updates crop cycles and rejects duplicate active cycles or invalid dates/transitions', async () => {
    const { farm } = await setupFarmWithIntelligenceAndSoil();

    // Invalid harvest date before plantingDate
    const badDates = await request(app)
      .post(`/api/farms/${farm._id}/crop-cycles`)
      .set('x-user-id', USER_ID)
      .send({
        cropName: 'Maize',
        plantingDate: '2026-06-15',
        expectedHarvestDate: '2026-06-01',
        status: 'active',
      });
    expect(badDates.status).toBe(400);

    // Valid active cycle
    const c1 = await request(app)
      .post(`/api/farms/${farm._id}/crop-cycles`)
      .set('x-user-id', USER_ID)
      .send({
        cropName: 'Maize',
        cropFamily: 'Poaceae',
        plantingDate: '2026-06-15',
        expectedHarvestDate: '2026-10-15',
        season: 'Kharif',
        status: 'active',
      });
    expect(c1.status).toBe(201);
    expect(c1.body.data.dataType).toBe('farmer_reported');

    // Duplicate active cycle rejected with 409
    const dup = await request(app)
      .post(`/api/farms/${farm._id}/crop-cycles`)
      .set('x-user-id', USER_ID)
      .send({
        cropName: 'Tomato',
        plantingDate: '2026-07-01',
        status: 'active',
      });
    expect(dup.status).toBe(409);

    // Mark harvested, then invalid transition back to active rejected
    const harvested = await request(app)
      .patch(`/api/farms/${farm._id}/crop-cycles/${c1.body.data._id}`)
      .set('x-user-id', USER_ID)
      .send({ status: 'harvested' });
    expect(harvested.status).toBe(200);
    expect(harvested.body.data.status).toBe('harvested');

    const invalidReopen = await request(app)
      .patch(`/api/farms/${farm._id}/crop-cycles/${c1.body.data._id}`)
      .set('x-user-id', USER_ID)
      .send({ status: 'active' });
    expect(invalidReopen.status).toBe(409);
  });

  it('2. Knowledge base lookup returns compatible & incompatible relationships with traceable sources', () => {
    const tomatoRels = lookupCompanionRelationships('Tomato');
    expect(tomatoRels.some((r) => r.companionCrop === 'Marigold' && r.compatibilityStatus === 'compatible')).toBe(true);
    expect(tomatoRels.some((r) => r.companionCrop === 'Fennel' && r.compatibilityStatus === 'incompatible')).toBe(true);
    for (const rel of tomatoRels) {
      expect(rel.sourceReferences.length).toBeGreaterThan(0);
    }
  });

  it('3. Rejects missing crop context, missing intelligence snapshot, or missing soil assessment', async () => {
    const { farm } = await setupFarmWithIntelligenceAndSoil({ withSoilAssessment: false });

    // Missing soil assessment -> 409
    const noSoil = await request(app)
      .post(`/api/farms/${farm._id}/companion-planting/recommendations`)
      .set('x-user-id', USER_ID)
      .send({ cropName: 'Maize' });
    expect(noSoil.status).toBe(409);
    expect(noSoil.body.error.code).toBe('SOIL_ASSESSMENT_REQUIRED');

    // Add soil assessment, still missing crop -> 409
    await generateSoilHealthAssessment({ farmId: farm._id, ownerId: OWNER_OID });
    const noCrop = await request(app)
      .post(`/api/farms/${farm._id}/companion-planting/recommendations`)
      .set('x-user-id', USER_ID)
      .send({});
    expect(noCrop.status).toBe(409);
    expect(noCrop.body.error.code).toBe('CROP_CONTEXT_REQUIRED');
  });

  it('4. Generates farm-context-aware recommendations and returns honest insufficient_evidence for unknown crops', async () => {
    const { farm } = await setupFarmWithIntelligenceAndSoil();

    await request(app)
      .post(`/api/farms/${farm._id}/crop-cycles`)
      .set('x-user-id', USER_ID)
      .send({
        cropName: 'Maize',
        cropFamily: 'Poaceae',
        plantingDate: '2026-06-15',
        status: 'active',
      });

    const recRes = await request(app)
      .post(`/api/farms/${farm._id}/companion-planting/recommendations`)
      .set('x-user-id', USER_ID)
      .send({});
    expect(recRes.status).toBe(201);
    expect(recRes.body.cached).toBe(false);
    expect(recRes.body.data.status).toBe('completed');
    expect(recRes.body.data.result.recommendations.length).toBeGreaterThanOrEqual(2);
    // Low moisture & >8 deg slope indicators from farm intelligence must be reflected
    const firstRec = recRes.body.data.result.recommendations[0];
    expect(firstRec.evidenceReferences.farmDerivedIndicators).toContain('soilBaseline.metrics.moistureIndicator=low');
    expect(firstRec.evidenceReferences.farmDerivedIndicators).toContain('soilBaseline.metrics.slopeErosionWatch=true');

    // Unknown crop -> honest insufficient_evidence
    const unknownRes = await request(app)
      .post(`/api/farms/${farm._id}/companion-planting/recommendations`)
      .set('x-user-id', USER_ID)
      .send({ cropName: 'Dragonfruit' });
    expect(unknownRes.status).toBe(201);
    expect(unknownRes.body.data.status).toBe('insufficient_evidence');
    expect(unknownRes.body.data.result.recommendations).toHaveLength(0);
  });

  it('5. Rejects mocked LLM output inventing unknown companion crops or altered compatibility', async () => {
    const { farm } = await setupFarmWithIntelligenceAndSoil();

    const hallucinatedExplainer = async () => ({
      primaryCrop: 'Maize',
      summary: 'Invented companion recommendation.',
      recommendations: [
        {
          primaryCrop: 'Maize',
          companionCrop: 'UnicornHerb',
          compatibilityStatus: 'compatible',
          benefits: ['Magic'],
          potentialRisks: [],
          plantingConsiderations: ['Plant closely'],
          reasoning: 'Invented claim.',
          evidenceReferences: {
            knowledgeBaseIds: ['kb-fake-1'],
            knowledgeBaseSources: ['Fake'],
            farmDerivedIndicators: [],
          },
          evidenceQuality: 'curated_extension_source',
          explanationSource: 'ai_assisted_validated',
          limitations: [],
        },
      ],
      limitations: [],
    });

    await expect(
      generateCompanionPlantingRecommendations({
        farmId: farm._id,
        ownerId: OWNER_OID,
        cropName: 'Maize',
        explainer: hallucinatedExplainer,
      })
    ).rejects.toMatchObject({ statusCode: 502, code: 'INVALID_ADVISOR_EVIDENCE_REFERENCE' });
  });

  it('6. Caches recommendations, invalidates on crop/snapshot changes, deduplicates concurrent calls, and preserves history', async () => {
    const { farm, snapshot } = await setupFarmWithIntelligenceAndSoil();

    const first = await generateCompanionPlantingRecommendations({
      farmId: farm._id,
      ownerId: OWNER_OID,
      cropName: 'Tomato',
    });
    expect(first.cached).toBe(false);
    expect(first.recommendation.version).toBe(1);

    // Cache hit
    const cached = await generateCompanionPlantingRecommendations({
      farmId: farm._id,
      ownerId: OWNER_OID,
      cropName: 'Tomato',
    });
    expect(cached.cached).toBe(true);
    expect(String(cached.recommendation._id)).toBe(String(first.recommendation._id));

    // Concurrent calls share execution
    const [c1, c2] = await Promise.all([
      generateCompanionPlantingRecommendations({
        farmId: farm._id,
        ownerId: OWNER_OID,
        cropName: 'Tomato',
        forceRefresh: true,
      }),
      generateCompanionPlantingRecommendations({
        farmId: farm._id,
        ownerId: OWNER_OID,
        cropName: 'Tomato',
        forceRefresh: true,
      }),
    ]);
    expect(String(c1.recommendation._id)).toBe(String(c2.recommendation._id));
    expect(c1.recommendation.version).toBe(2);

    // Invalidation when intelligence snapshot version changes
    const snapV2 = await FarmIntelligenceSnapshot.create({
      farmId: farm._id,
      boundaryId: snapshot.boundaryId,
      boundaryVersion: 1,
      snapshotVersion: 2,
      inputHash: `hash-v2-${farm._id}`,
      status: 'complete',
      dataQuality: { sourcesAvailable: 3, sourcesExpected: 3 },
      processingVersion: 'intel-v1.0',
      generatedAt: new Date(),
    });
    await Farm.updateOne({ _id: farm._id }, { $set: { currentIntelligenceSnapshotId: snapV2._id } });

    const afterSnapUpdate = await generateCompanionPlantingRecommendations({
      farmId: farm._id,
      ownerId: OWNER_OID,
      cropName: 'Tomato',
    });
    expect(afterSnapUpdate.cached).toBe(false);
    expect(afterSnapUpdate.recommendation.version).toBe(3);

    // History preserved (3 versions)
    const histRes = await request(app)
      .get(`/api/farms/${farm._id}/companion-planting/recommendations`)
      .set('x-user-id', USER_ID);
    expect(histRes.status).toBe(200);
    expect(histRes.body.data).toHaveLength(3);
    expect(histRes.body.data[0].validityStatus).toBe('valid');
    expect(histRes.body.data[1].validityStatus).toBe('superseded');
    expect(histRes.body.data[2].validityStatus).toBe('superseded');
  });

  it('7. Detects stale recommendations on /latest after dependency change, ignores unrelated farm edits, and preserves valid rec on failed refresh', async () => {
    const { farm, snapshot } = await setupFarmWithIntelligenceAndSoil();

    const v1 = await generateCompanionPlantingRecommendations({
      farmId: farm._id,
      ownerId: OWNER_OID,
      cropName: 'Maize',
    });
    expect(v1.recommendation.validityStatus).toBe('valid');

    // Unrelated farm property update (description) must NOT invalidate recommendation
    await Farm.updateOne({ _id: farm._id }, { $set: { description: 'Updated notes' } });
    const latestValid = await request(app)
      .get(`/api/farms/${farm._id}/companion-planting/recommendations/latest`)
      .set('x-user-id', USER_ID);
    expect(latestValid.status).toBe(200);
    expect(latestValid.body.data.validityStatus).toBe('valid');

    // Failed forceRefresh records FAILED AdvisorRun and preserves existing valid v1 recommendation
    await expect(
      generateCompanionPlantingRecommendations({
        farmId: farm._id,
        ownerId: OWNER_OID,
        cropName: 'Maize',
        forceRefresh: true,
        explainer: async () => {
          throw new Error('Simulated explainer outage');
        },
      })
    ).rejects.toThrow('Simulated explainer outage');

    const failedRun = await AdvisorRun.findOne({ farmId: farm._id, status: 'FAILED' }).lean();
    expect(failedRun).toBeTruthy();

    const stillValidAfterFailure = await request(app)
      .get(`/api/farms/${farm._id}/companion-planting/recommendations/latest`)
      .set('x-user-id', USER_ID);
    expect(stillValidAfterFailure.status).toBe(200);
    expect(stillValidAfterFailure.body.data.version).toBe(1);

    // Dependency change (new snapshot) marks v1 stale on /latest
    const snapV2 = await FarmIntelligenceSnapshot.create({
      farmId: farm._id,
      boundaryId: snapshot.boundaryId,
      boundaryVersion: 1,
      snapshotVersion: 2,
      inputHash: `hash-stale-${farm._id}`,
      status: 'complete',
      dataQuality: { sourcesAvailable: 3, sourcesExpected: 3 },
      processingVersion: 'intel-v1.0',
      generatedAt: new Date(),
    });
    await Farm.updateOne({ _id: farm._id }, { $set: { currentIntelligenceSnapshotId: snapV2._id } });

    const staleRes = await request(app)
      .get(`/api/farms/${farm._id}/companion-planting/recommendations/latest`)
      .set('x-user-id', USER_ID);
    expect(staleRes.status).toBe(409);
    expect(staleRes.body.error.code).toBe('RECOMMENDATION_STALE');
    expect(staleRes.body.error.details.regenerationRequired).toBe(true);

    const v1Doc = await AdvisorRecommendation.findById(v1.recommendation._id).lean();
    expect(v1Doc.validityStatus).toBe('stale');
  });

  it('8. Enforces crop-cycle cross-farm/superseded-boundary rejection and atomic concurrent active cycle protection', async () => {
    const { farm, boundary } = await setupFarmWithIntelligenceAndSoil();
    const otherUser = '222222222222222222222222';

    // Concurrent active crop-cycle creation -> only 1 succeeds (201), other gets 409
    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/farms/${farm._id}/crop-cycles`)
        .set('x-user-id', USER_ID)
        .send({ cropName: 'Maize', plantingDate: '2026-06-01', status: 'active' }),
      request(app)
        .post(`/api/farms/${farm._id}/crop-cycles`)
        .set('x-user-id', USER_ID)
        .send({ cropName: 'Tomato', plantingDate: '2026-06-01', status: 'active' }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const createdCycle = r1.status === 201 ? r1.body.data : r2.body.data;

    // Cross-farm access rejected
    const crossFarmPatch = await request(app)
      .patch(`/api/farms/${farm._id}/crop-cycles/${createdCycle._id}`)
      .set('x-user-id', otherUser)
      .send({ status: 'harvested' });
    expect(crossFarmPatch.status).toBe(403);

    // Superseded boundary cannot be used for new crop cycles
    const supersededBoundary = await FarmBoundary.create({
      farmId: farm._id,
      version: 2,
      geometry: SAMPLE_GEOMETRY,
      areaSqMeters: 45000,
      perimeterMeters: 850,
      status: 'superseded',
      createdBy: OWNER_OID,
    });
    const supersededCycle = await request(app)
      .post(`/api/farms/${farm._id}/crop-cycles`)
      .set('x-user-id', USER_ID)
      .send({
        boundaryId: String(supersededBoundary._id),
        cropName: 'Sorghum',
        plantingDate: '2026-06-01',
        status: 'planned',
      });
    expect(supersededCycle.status).toBe(400);
    expect(supersededCycle.body.error.code).toBe('CONFIRMED_BOUNDARY_REQUIRED');
    expect(boundary._id).toBeTruthy();
  });
});
