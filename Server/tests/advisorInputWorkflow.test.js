import { describe, it, expect } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { Farm } from '../src/modules/farms/farm.model.js';
import { FarmBoundary } from '../src/modules/boundaries/farmBoundary.model.js';
import { FarmIntelligenceSnapshot } from '../src/modules/intelligence/farmIntelligenceSnapshot.model.js';
import { FarmBaseline } from '../src/modules/baselines/farmBaseline.model.js';
import { FarmCropCycle } from '../src/modules/crop-cycles/farmCropCycle.model.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLIENT_SRC = path.resolve(__dirname, '../../client/src');

const USER_ID = '666666666666666666666666';
const OTHER_USER_ID = '777777777777777777777777';
const OWNER_OID = new mongoose.Types.ObjectId(USER_ID);
const OTHER_OID = new mongoose.Types.ObjectId(OTHER_USER_ID);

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

async function createReadyFarm(ownerOid = OWNER_OID, name = 'Advisor Input Farm') {
  const farm = await Farm.create({ ownerId: ownerOid, name, status: 'active' });
  const boundary = await FarmBoundary.create({
    farmId: farm._id,
    version: 1,
    geometry: POLYGON,
    areaSqMeters: 45000,
    perimeterMeters: 850,
    status: 'confirmed',
    createdBy: ownerOid,
    confirmedAt: new Date(),
  });
  farm.currentBoundaryId = boundary._id;
  await farm.save();

  const snapshot = await FarmIntelligenceSnapshot.create({
    farmId: farm._id,
    boundaryId: boundary._id,
    boundaryVersion: 1,
    snapshotVersion: 1,
    inputHash: `input-${farm._id}`,
    status: 'partial',
    soilMetrics: {
      soilMoisture: {
        value: 0.18,
        unit: 'm3/m3',
        dataType: 'modelled',
        source: 'agromonitoring',
        observedAt: new Date(),
      },
    },
    dataQuality: { sourcesAvailable: 1, sourcesExpected: 3 },
    limitations: ['Sentinel-2 unavailable.'],
    generatedAt: new Date(),
  });
  farm.currentIntelligenceSnapshotId = snapshot._id;
  await farm.save();

  await FarmBaseline.create({
    farmId: farm._id,
    boundaryId: boundary._id,
    boundaryVersion: 1,
    intelligenceSnapshotId: snapshot._id,
    intelligenceSnapshotVersion: 1,
    dependencyHash: `soil-${farm._id}`,
    version: 1,
    status: 'completed',
    assessmentStatus: 'limited_evidence',
    summary: { text: 'Soil moisture is 0.18 m3/m3.', missingInformation: ['Lab NPK'] },
    findings: [],
    limitations: ['Modelled estimate only.'],
    generatedAt: new Date(),
  });

  return { farm, boundary, snapshot };
}

describe('Advisor Input Requirements & Dynamic Crop Context Workflows', () => {
  it('exposes KB-backed crop and restoration catalog via GET /api/advisors/catalog', async () => {
    const res = await request(app)
      .get('/api/advisors/catalog')
      .set('x-user-id', USER_ID);

    expect(res.status).toBe(200);
    expect(res.body.data.companionCrops).toEqual(expect.arrayContaining(['Maize', 'Tomato']));
    expect(res.body.data.rotationCrops).toEqual(expect.arrayContaining(['Maize', 'Rice']));
    expect(res.body.data.restorationFocusAreas.length).toBeGreaterThan(0);
    expect(res.body.data.seasons).toContain('Kharif');
  });

  it('allows Soil Health and Soil Restoration without crop cycles, while Companion and Rotation require crop context', async () => {
    const { farm } = await createReadyFarm();

    // Soil Health works without crop cycle
    const soilRes = await request(app)
      .post(`/api/farms/${farm._id}/soil-health/assessments`)
      .set('x-user-id', USER_ID)
      .send({});
    expect([200, 201]).toContain(soilRes.status);

    // Soil Restoration works without crop cycle or focusArea
    const restRes = await request(app)
      .post(`/api/farms/${farm._id}/soil-restoration/recommendations`)
      .set('x-user-id', USER_ID)
      .send({});
    expect([200, 201]).toContain(restRes.status);

    // Companion Planting rejects missing crop context
    const compMissing = await request(app)
      .post(`/api/farms/${farm._id}/companion-planting/recommendations`)
      .set('x-user-id', USER_ID)
      .send({});
    expect(compMissing.status).toBe(409);
    expect(compMissing.body.error.code).toBe('CROP_CONTEXT_REQUIRED');

    // Companion Planting succeeds when cropName is provided
    const compValid = await request(app)
      .post(`/api/farms/${farm._id}/companion-planting/recommendations`)
      .set('x-user-id', USER_ID)
      .send({ cropName: 'Maize', season: 'Kharif' });
    expect(compValid.status).toBe(201);

    // Crop Rotation rejects missing crop context even if a planned crop exists
    await FarmCropCycle.create({
      farmId: farm._id,
      boundaryId: farm.currentBoundaryId,
      cropName: 'Maize',
      cropFamily: 'Poaceae',
      plantingDate: new Date('2026-07-01T00:00:00Z'),
      status: 'planned',
      recordedBy: OWNER_OID,
    });

    const rotPlannedOnly = await request(app)
      .post(`/api/farms/${farm._id}/crop-rotation/recommendations`)
      .set('x-user-id', USER_ID)
      .send({});
    expect(rotPlannedOnly.status).toBe(409);
    expect(rotPlannedOnly.body.error.code).toBe('CROP_CONTEXT_REQUIRED');

    // Crop Rotation succeeds when currentCrop is supplied
    const rotWithCrop = await request(app)
      .post(`/api/farms/${farm._id}/crop-rotation/recommendations`)
      .set('x-user-id', USER_ID)
      .send({ currentCrop: 'Maize', season: 'Rabi' });
    expect(rotWithCrop.status).toBe(201);
  });

  it('rejects cross-farm cropCycleId references and invalidates cache when season changes', async () => {
    const { farm } = await createReadyFarm();
    const { farm: otherFarm, boundary: otherBoundary } = await createReadyFarm(
      OTHER_OID,
      'Other User Farm'
    );

    const otherCycle = await FarmCropCycle.create({
      farmId: otherFarm._id,
      boundaryId: otherBoundary._id,
      cropName: 'Tomato',
      cropFamily: 'Solanaceae',
      plantingDate: new Date('2026-06-15T00:00:00Z'),
      status: 'active',
      recordedBy: OTHER_OID,
    });

    const crossFarmRes = await request(app)
      .post(`/api/farms/${farm._id}/companion-planting/recommendations`)
      .set('x-user-id', USER_ID)
      .send({ cropCycleId: String(otherCycle._id) });
    expect(crossFarmRes.status).toBe(404);
    expect(crossFarmRes.body.error.code).toBe('CROP_CYCLE_NOT_FOUND');

    // Cache hit for identical input vs cache miss when season changes
    const first = await request(app)
      .post(`/api/farms/${farm._id}/crop-rotation/recommendations`)
      .set('x-user-id', USER_ID)
      .send({ currentCrop: 'Maize', season: 'Kharif' });
    expect(first.status).toBe(201);
    expect(first.body.cached).toBe(false);

    const cachedHit = await request(app)
      .post(`/api/farms/${farm._id}/crop-rotation/recommendations`)
      .set('x-user-id', USER_ID)
      .send({ currentCrop: 'Maize', season: 'Kharif' });
    expect(cachedHit.status).toBe(200);
    expect(cachedHit.body.cached).toBe(true);

    const seasonChanged = await request(app)
      .post(`/api/farms/${farm._id}/crop-rotation/recommendations`)
      .set('x-user-id', USER_ID)
      .send({ currentCrop: 'Maize', season: 'Rabi' });
    expect(seasonChanged.status).toBe(201);
    expect(seasonChanged.body.cached).toBe(false);
  });

  it('verifies frontend uses isolated advisor context forms and catalog instead of hardcoded crop lists', () => {
    const panelSrc = fs.readFileSync(
      path.join(CLIENT_SRC, 'features/farms/FarmAdvisorsPanel.tsx'),
      'utf8'
    );
    const controlsSrc = fs.readFileSync(
      path.join(CLIENT_SRC, 'features/farms/CropContextControls.tsx'),
      'utf8'
    );

    expect(panelSrc).toContain('companionCropName');
    expect(panelSrc).toContain('rotationCropName');
    expect(panelSrc).toContain('advisorsService.getCatalog()');
    expect(panelSrc).toContain('CompanionContextForm');
    expect(panelSrc).toContain('RotationContextForm');
    expect(panelSrc).toContain('SoilRestorationContextForm');
    expect(panelSrc).toContain('SoilHealthContextNote');

    expect(controlsSrc).toContain('CropSelector');
    expect(controlsSrc).toContain('Planned (not yet cultivated)');
    expect(controlsSrc).toContain('catalog?.companionCrops');
    expect(controlsSrc).toContain('catalog?.rotationCrops');
  });
});
