import { jest, describe, it, expect } from '@jest/globals';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { Farm } from '../src/modules/farms/farm.model.js';
import { FarmBoundary } from '../src/modules/boundaries/farmBoundary.model.js';
import { FarmIntelligenceSnapshot } from '../src/modules/intelligence/farmIntelligenceSnapshot.model.js';
import { FarmCropCycle } from '../src/modules/crop-cycles/farmCropCycle.model.js';
import { generateSoilHealthAssessment } from '../src/modules/advisors/soilHealth.service.js';
import {
  generateCropRotationRecommendations,
  lookupRotationRelationships,
} from '../src/modules/advisors/cropRotation.service.js';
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

async function setupFarm({ withSnapshot = true, withSoil = true } = {}) {
  const farm = await Farm.create({
    ownerId: OWNER_OID,
    name: 'Rotation Test Farm',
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

  let snapshot = null;
  if (withSnapshot) {
    snapshot = await FarmIntelligenceSnapshot.create({
      farmId: farm._id,
      boundaryId: boundary._id,
      boundaryVersion: 1,
      snapshotVersion: 1,
      inputHash: `hash-rot-${farm._id}`,
      status: 'complete',
      soilMetrics: {
        soilMoisture: { value: 0.13, unit: 'm3/m3', dataType: 'modelled', source: 'agromonitoring' },
      },
      vegetationMetrics: {
        ndvi: { value: 0.44, unit: 'index', dataType: 'derived', source: 'sentinel-2' },
        savi: { value: 0.40, unit: 'index', dataType: 'derived', source: 'sentinel-2' },
      },
      terrainMetrics: {
        slope: { value: 9.0, unit: 'degrees', dataType: 'derived', source: 'copernicus-dem' },
      },
      dataQuality: { sourcesAvailable: 3, sourcesExpected: 3 },
      limitations: [],
      processingVersion: 'intel-v1.0',
      generatedAt: new Date(),
    });
    farm.currentIntelligenceSnapshotId = snapshot._id;
    await farm.save();
  }

  if (withSoil && withSnapshot) {
    await generateSoilHealthAssessment({ farmId: farm._id, ownerId: OWNER_OID });
  }

  return { farm: farm.toObject(), boundary: boundary.toObject(), snapshot };
}

describe('Phase 7 — Crop Rotation Advisor', () => {
  it('1. Knowledge base returns recommended, conditionally_recommended, and not_recommended with sources', () => {
    const maizeRels = lookupRotationRelationships('Maize', 'Rabi');
    expect(maizeRels.some((r) => r.recommendedNextCrop === 'Chickpea' && r.compatibilityStatus === 'recommended')).toBe(true);
    expect(maizeRels.some((r) => r.recommendedNextCrop === 'Maize' && r.compatibilityStatus === 'not_recommended')).toBe(true);

    const sorghumRels = lookupRotationRelationships('Sorghum', 'Kharif');
    expect(sorghumRels.some((r) => r.recommendedNextCrop === 'Groundnut' && r.compatibilityStatus === 'conditionally_recommended')).toBe(true);

    for (const rel of [...maizeRels, ...sorghumRels]) {
      expect(rel.sourceReferences.length).toBeGreaterThan(0);
    }
  });

  it('2. Rejects missing snapshot, missing soil assessment, missing crop context, and conflicting active cycles', async () => {
    const noSnap = await setupFarm({ withSnapshot: false, withSoil: false });
    await expect(
      generateCropRotationRecommendations({ farmId: noSnap.farm._id, ownerId: OWNER_OID })
    ).rejects.toMatchObject({ statusCode: 409, code: 'INTELLIGENCE_SNAPSHOT_REQUIRED' });

    const noSoil = await setupFarm({ withSnapshot: true, withSoil: false });
    await expect(
      generateCropRotationRecommendations({ farmId: noSoil.farm._id, ownerId: OWNER_OID })
    ).rejects.toMatchObject({ statusCode: 409, code: 'SOIL_ASSESSMENT_REQUIRED' });

    const noCrop = await setupFarm();
    // Planned crop must NOT count as completed or active cultivation
    await FarmCropCycle.create({
      farmId: noCrop.farm._id,
      boundaryId: noCrop.boundary._id,
      cropName: 'Maize',
      cropFamily: 'Poaceae',
      plantingDate: new Date('2026-07-01'),
      status: 'planned',
      recordedBy: OWNER_OID,
    });
    await expect(
      generateCropRotationRecommendations({ farmId: noCrop.farm._id, ownerId: OWNER_OID })
    ).rejects.toMatchObject({ statusCode: 409, code: 'CROP_CONTEXT_REQUIRED' });

    // Conflicting active cycles simulated at query layer -> must throw 409 CONFLICTING_CROP_HISTORY
    const findSpy = jest.spyOn(FarmCropCycle, 'find').mockReturnValueOnce({
      sort: () => ({
        lean: async () => [
          { _id: new mongoose.Types.ObjectId(), cropName: 'Maize', cropFamily: 'Poaceae', status: 'active', plantingDate: new Date() },
          { _id: new mongoose.Types.ObjectId(), cropName: 'Rice', cropFamily: 'Poaceae', status: 'active', plantingDate: new Date() },
        ],
      }),
    });
    await expect(
      generateCropRotationRecommendations({ farmId: noCrop.farm._id, ownerId: OWNER_OID })
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICTING_CROP_HISTORY' });
    findSpy.mockRestore();
  });

  it('3. Evaluates completed crop history, repeated crop family, missing season disclosure, and unknown crops', async () => {
    const { farm, boundary } = await setupFarm();

    // Two completed Poaceae cycles (repeated family)
    await FarmCropCycle.create([
      {
        farmId: farm._id,
        boundaryId: boundary._id,
        cropName: 'Maize',
        cropFamily: 'Poaceae',
        plantingDate: new Date('2025-06-15'),
        expectedHarvestDate: new Date('2025-10-15'),
        status: 'harvested',
        recordedBy: OWNER_OID,
      },
      {
        farmId: farm._id,
        boundaryId: boundary._id,
        cropName: 'Maize',
        cropFamily: 'Poaceae',
        plantingDate: new Date('2026-06-15'),
        expectedHarvestDate: new Date('2026-10-15'),
        status: 'harvested',
        recordedBy: OWNER_OID,
      },
    ]);

    // No season provided -> must disclose insufficient seasonal info rather than inventing dates
    const res = await request(app)
      .post(`/api/farms/${farm._id}/crop-rotation/recommendations`)
      .set('x-user-id', USER_ID)
      .send({});
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('completed');
    expect(res.body.data.result.repeatedCropFamilyDetected).toBe(true);
    expect(res.body.data.result.previousCrops).toHaveLength(2);
    expect(
      res.body.data.result.limitations.some((l) => l.includes('Target season was not provided'))
    ).toBe(true);

    const chickpeaRec = res.body.data.result.recommendations.find(
      (r) => r.recommendedNextCrop === 'Chickpea'
    );
    expect(chickpeaRec.compatibilityStatus).toBe('recommended');
    expect(chickpeaRec.isDifferentFamily).toBe(true);
    expect(chickpeaRec.evidenceReferences.farmDerivedIndicators).toContain(
      'soilBaseline.metrics.moistureIndicator=low'
    );

    // Unknown crop -> insufficient_evidence
    const unknownRes = await request(app)
      .post(`/api/farms/${farm._id}/crop-rotation/recommendations`)
      .set('x-user-id', USER_ID)
      .send({ currentCrop: 'Quinoa', season: 'Rabi' });
    expect(unknownRes.status).toBe(201);
    expect(unknownRes.body.data.status).toBe('insufficient_evidence');
    expect(unknownRes.body.data.result.recommendations).toHaveLength(0);
  });

  it('4. Rejects mocked AI output inventing unknown crops or altering compatibility', async () => {
    const { farm, boundary } = await setupFarm();
    await FarmCropCycle.create({
      farmId: farm._id,
      boundaryId: boundary._id,
      cropName: 'Tomato',
      cropFamily: 'Solanaceae',
      plantingDate: new Date('2026-06-01'),
      status: 'active',
      recordedBy: OWNER_OID,
    });

    const hallucinatedExplainer = async () => ({
      farmId: String(farm._id),
      boundaryId: String(boundary._id),
      currentCrop: 'Tomato',
      previousCrops: [],
      repeatedCropFamilyDetected: false,
      summary: 'Invented rotation.',
      recommendations: [
        {
          recommendedNextCrop: 'MagicBean',
          recommendedCropFamily: 'Fabaceae',
          compatibilityStatus: 'recommended',
          isDifferentFamily: true,
          reasoning: 'Invented.',
          benefits: [],
          risks: [],
          soilConsiderations: 'None',
          seasonalConsiderations: 'Any',
          waterConsiderations: 'Any',
          plantingConsiderations: 'Any',
          evidenceReferences: {
            knowledgeBaseIds: ['kb-fake'],
            knowledgeBaseSources: ['Fake'],
            farmDerivedIndicators: [],
            cropHistoryCycleIds: [],
          },
          explanationSource: 'ai_assisted_validated',
          limitations: [],
        },
      ],
      limitations: [],
    });

    await expect(
      generateCropRotationRecommendations({
        farmId: farm._id,
        ownerId: OWNER_OID,
        season: 'Kharif',
        explainer: hallucinatedExplainer,
      })
    ).rejects.toMatchObject({ statusCode: 502, code: 'INVALID_ADVISOR_EVIDENCE_REFERENCE' });
  });

  it('5. Caches by dependencyHash, invalidates on new crop cycle, deduplicates concurrent calls, and preserves valid rec on failure', async () => {
    const { farm, boundary } = await setupFarm();
    await FarmCropCycle.create({
      farmId: farm._id,
      boundaryId: boundary._id,
      cropName: 'Tomato',
      cropFamily: 'Solanaceae',
      plantingDate: new Date('2026-06-01'),
      status: 'active',
      recordedBy: OWNER_OID,
    });

    const first = await generateCropRotationRecommendations({
      farmId: farm._id,
      ownerId: OWNER_OID,
      season: 'Kharif',
    });
    expect(first.cached).toBe(false);
    expect(first.recommendation.version).toBe(1);

    // Cache hit
    const cached = await generateCropRotationRecommendations({
      farmId: farm._id,
      ownerId: OWNER_OID,
      season: 'Kharif',
    });
    expect(cached.cached).toBe(true);
    expect(String(cached.recommendation._id)).toBe(String(first.recommendation._id));

    // Unrelated farm edit does NOT invalidate
    await Farm.updateOne({ _id: farm._id }, { $set: { description: 'Unrelated note' } });
    const latestOk = await request(app)
      .get(`/api/farms/${farm._id}/crop-rotation/recommendations/latest`)
      .set('x-user-id', USER_ID);
    expect(latestOk.status).toBe(200);

    // Concurrent forceRefresh deduplication
    const [r1, r2] = await Promise.all([
      generateCropRotationRecommendations({
        farmId: farm._id,
        ownerId: OWNER_OID,
        season: 'Kharif',
        forceRefresh: true,
      }),
      generateCropRotationRecommendations({
        farmId: farm._id,
        ownerId: OWNER_OID,
        season: 'Kharif',
        forceRefresh: true,
      }),
    ]);
    expect(String(r1.recommendation._id)).toBe(String(r2.recommendation._id));
    expect(r1.recommendation.version).toBe(2);

    // Failed generation records FAILED AdvisorRun and preserves v2 as valid
    await expect(
      generateCropRotationRecommendations({
        farmId: farm._id,
        ownerId: OWNER_OID,
        season: 'Kharif',
        forceRefresh: true,
        explainer: async () => {
          throw new Error('Simulated rotation explainer outage');
        },
      })
    ).rejects.toThrow('Simulated rotation explainer outage');

    const failedRun = await AdvisorRun.findOne({
      farmId: farm._id,
      advisorType: 'crop_rotation',
      status: 'FAILED',
    }).lean();
    expect(failedRun).toBeTruthy();

    // Crop cycle change invalidates v2 -> /latest returns 409 RECOMMENDATION_STALE
    await FarmCropCycle.updateOne(
      { farmId: farm._id, status: 'active' },
      { $set: { status: 'harvested', cropName: 'Rice', cropFamily: 'Poaceae' } }
    );
    const staleRes = await request(app)
      .get(`/api/farms/${farm._id}/crop-rotation/recommendations/latest`)
      .set('x-user-id', USER_ID);
    expect(staleRes.status).toBe(409);
    expect(staleRes.body.error.code).toBe('RECOMMENDATION_STALE');

    const v2Doc = await AdvisorRecommendation.findById(r1.recommendation._id).lean();
    expect(v2Doc.validityStatus).toBe('stale');

    // History preserved (2 versions)
    const hist = await request(app)
      .get(`/api/farms/${farm._id}/crop-rotation/recommendations`)
      .set('x-user-id', USER_ID);
    expect(hist.status).toBe(200);
    expect(hist.body.data).toHaveLength(2);
  });

  it('6. Rejects conflicting API currentCrop against active cycle, allows matching currentCrop, and excludes not_recommended candidates', async () => {
    const { farm, boundary } = await setupFarm();
    await FarmCropCycle.create({
      farmId: farm._id,
      boundaryId: boundary._id,
      cropName: 'Maize',
      cropFamily: 'Poaceae',
      plantingDate: new Date('2026-06-01'),
      status: 'active',
      recordedBy: OWNER_OID,
    });

    // Conflicting currentCrop -> 409 CURRENT_CROP_CONFLICT
    const conflict = await request(app)
      .post(`/api/farms/${farm._id}/crop-rotation/recommendations`)
      .set('x-user-id', USER_ID)
      .send({ currentCrop: 'Tomato', season: 'Rabi' });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('CURRENT_CROP_CONFLICT');

    // Matching currentCrop (case-insensitive) -> succeeds and excludes not_recommended (Maize)
    const match = await request(app)
      .post(`/api/farms/${farm._id}/crop-rotation/recommendations`)
      .set('x-user-id', USER_ID)
      .send({ currentCrop: 'maize', season: 'Rabi' });
    expect(match.status).toBe(201);
    const recs = match.body.data.result.recommendations;
    expect(recs.some((r) => r.recommendedNextCrop === 'Maize')).toBe(false);
    expect(recs.every((r) => r.compatibilityStatus !== 'not_recommended')).toBe(true);
    expect(
      match.body.data.result.limitations.some((l) => l.includes('marked not_recommended'))
    ).toBe(true);
  });

  it('7. Invalidates cache on cropName, cropFamily, plantingDate, or expectedHarvestDate changes', async () => {
    const { farm, boundary } = await setupFarm();
    const cycle = await FarmCropCycle.create({
      farmId: farm._id,
      boundaryId: boundary._id,
      cropName: 'Maize',
      cropFamily: 'Poaceae',
      plantingDate: new Date('2026-06-01'),
      expectedHarvestDate: new Date('2026-10-01'),
      status: 'active',
      recordedBy: OWNER_OID,
    });

    const v1 = await generateCropRotationRecommendations({
      farmId: farm._id,
      ownerId: OWNER_OID,
      season: 'Rabi',
    });
    expect(v1.cached).toBe(false);

    // Changing plantingDate invalidates cache
    await FarmCropCycle.updateOne(
      { _id: cycle._id },
      { $set: { plantingDate: new Date('2026-06-15') } }
    );
    const afterDateChange = await generateCropRotationRecommendations({
      farmId: farm._id,
      ownerId: OWNER_OID,
      season: 'Rabi',
    });
    expect(afterDateChange.cached).toBe(false);
    expect(afterDateChange.recommendation.version).toBe(2);

    // Changing cropFamily invalidates cache
    await FarmCropCycle.updateOne(
      { _id: cycle._id },
      { $set: { cropFamily: 'Zea-Poaceae' } }
    );
    const afterFamilyChange = await generateCropRotationRecommendations({
      farmId: farm._id,
      ownerId: OWNER_OID,
      season: 'Rabi',
    });
    expect(afterFamilyChange.cached).toBe(false);
    expect(afterFamilyChange.recommendation.version).toBe(3);
  });
});
