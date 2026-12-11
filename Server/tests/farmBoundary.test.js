import request from 'supertest';
import mongoose from 'mongoose';
import { jest, describe, it, expect } from '@jest/globals';
import app from '../src/app.js';
import { Farm } from '../src/modules/farms/farm.model.js';
import { FarmBoundary } from '../src/modules/boundaries/farmBoundary.model.js';
import { FarmObservation } from '../src/modules/observations/farmObservation.model.js';

const FARMER_A = '111111111111111111111111';
const FARMER_B = '222222222222222222222222';

// ~100m x ~100m square near Sabarmati, Gujarat (GeoJSON order: [lng, lat])
const VALID_POLYGON_1 = {
  type: 'Polygon',
  coordinates: [
    [
      [72.571, 23.022],
      [72.572, 23.022],
      [72.572, 23.023],
      [72.571, 23.023],
      [72.571, 23.022],
    ],
  ],
};

// Larger polygon overlapping VALID_POLYGON_1
const OVERLAPPING_POLYGON = {
  type: 'Polygon',
  coordinates: [
    [
      [72.5712, 23.0222],
      [72.5725, 23.0222],
      [72.5725, 23.0235],
      [72.5712, 23.0235],
      [72.5712, 23.0222],
    ],
  ],
};

// Updated polygon for version 2
const VALID_POLYGON_2 = {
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

describe('Krishimitra AI — Model 1: Farms, Boundaries & Geospatial Resolution', () => {
  it('1. Health check endpoint returns ok', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('ok');
  });

  it('2. Creates a farm and scopes listing to the authenticated owner', async () => {
    const createRes = await request(app)
      .post('/api/farms')
      .set('x-user-id', FARMER_A)
      .send({ name: 'Sabarmati East Field', description: 'North plot near canal' });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.name).toBe('Sabarmati East Field');
    expect(createRes.body.data.status).toBe('draft');
    expect(createRes.body.data.currentBoundaryId).toBeNull();

    const listARes = await request(app).get('/api/farms').set('x-user-id', FARMER_A);
    expect(listARes.status).toBe(200);
    expect(listARes.body.data).toHaveLength(1);

    const listBRes = await request(app).get('/api/farms').set('x-user-id', FARMER_B);
    expect(listBRes.status).toBe(200);
    expect(listBRes.body.data).toHaveLength(0);
  });

  it('3. Enforces farm ownership authorization across users', async () => {
    const createRes = await request(app)
      .post('/api/farms')
      .set('x-user-id', FARMER_A)
      .send({ name: 'Farmer A Private Plot' });

    const farmId = createRes.body.data._id;

    const getByB = await request(app).get(`/api/farms/${farmId}`).set('x-user-id', FARMER_B);
    expect(getByB.status).toBe(403);

    const boundaryByB = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_B)
      .send({ geometry: VALID_POLYGON_1 });
    expect(boundaryByB.status).toBe(403);
  });

  it('4. Rejects invalid boundary geometries (unclosed ring, out-of-range coords, self-intersection, zero area)', async () => {
    const farmRes = await request(app)
      .post('/api/farms')
      .set('x-user-id', FARMER_A)
      .send({ name: 'Validation Test Farm' });
    const farmId = farmRes.body.data._id;

    // Unclosed ring
    const unclosed = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [72.571, 23.022],
              [72.572, 23.022],
              [72.572, 23.023],
              [72.571, 23.023],
            ],
          ],
        },
      });
    expect(unclosed.status).toBe(400);
    expect(unclosed.body.error.code).toBe('UNCLOSED_RING');

    // Out-of-range latitude
    const badLat = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [72.571, 95.0],
              [72.572, 95.0],
              [72.572, 96.0],
              [72.571, 95.0],
            ],
          ],
        },
      });
    expect(badLat.status).toBe(400);
    expect(badLat.body.error.code).toBe('LATITUDE_OUT_OF_RANGE');

    // Self-intersecting bowtie polygon
    const bowtie = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [72.571, 23.022],
              [72.572, 23.023],
              [72.572, 23.022],
              [72.571, 23.023],
              [72.571, 23.022],
            ],
          ],
        },
      });
    expect(bowtie.status).toBe(400);
    expect(bowtie.body.error.code).toBe('SELF_INTERSECTING_POLYGON');

    // Zero area degenerate polygon
    const zeroArea = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [72.571, 23.022],
              [72.571, 23.022],
              [72.571, 23.022],
              [72.571, 23.022],
            ],
          ],
        },
      });
    expect(zeroArea.status).toBe(400);
    expect(zeroArea.body.error.code).toBe('ZERO_AREA_POLYGON');
  });

  it('5. Computes authoritative server-side area and perimeter on draft boundary creation', async () => {
    const farmRes = await request(app)
      .post('/api/farms')
      .set('x-user-id', FARMER_A)
      .send({ name: 'Measurement Farm' });
    const farmId = farmRes.body.data._id;

    const res = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({ geometry: VALID_POLYGON_1 });

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('draft');
    expect(res.body.data.version).toBe(1);
    // ~102m x 111m => ~11,300 sq meters, ~427m perimeter
    expect(res.body.data.areaSqMeters).toBeGreaterThan(10000);
    expect(res.body.data.areaSqMeters).toBeLessThan(13000);
    expect(res.body.data.perimeterMeters).toBeGreaterThan(400);
    expect(res.body.data.perimeterMeters).toBeLessThan(460);
  });

  it('6. Accepts overlapping polygons across separate farms without automatic merging', async () => {
    const farm1 = await request(app)
      .post('/api/farms')
      .set('x-user-id', FARMER_A)
      .send({ name: 'Plot Alpha' });
    const farm2 = await request(app)
      .post('/api/farms')
      .set('x-user-id', FARMER_A)
      .send({ name: 'Plot Beta' });

    const b1 = await request(app)
      .post(`/api/farms/${farm1.body.data._id}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({ geometry: VALID_POLYGON_1 });
    const b2 = await request(app)
      .post(`/api/farms/${farm2.body.data._id}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({ geometry: OVERLAPPING_POLYGON });

    expect(b1.status).toBe(201);
    expect(b2.status).toBe(201);

    const c1 = await request(app)
      .post(`/api/farms/${farm1.body.data._id}/boundaries/${b1.body.data._id}/confirm`)
      .set('x-user-id', FARMER_A);
    const c2 = await request(app)
      .post(`/api/farms/${farm2.body.data._id}/boundaries/${b2.body.data._id}/confirm`)
      .set('x-user-id', FARMER_A);

    expect(c1.status).toBe(200);
    expect(c2.status).toBe(200);
  });

  it('7. Draft boundary does not replace current confirmed boundary until explicitly confirmed', async () => {
    const farmRes = await request(app)
      .post('/api/farms')
      .set('x-user-id', FARMER_A)
      .send({ name: 'Lifecycle Farm' });
    const farmId = farmRes.body.data._id;

    // Create and confirm v1
    const v1Res = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({ geometry: VALID_POLYGON_1 });
    const v1Id = v1Res.body.data._id;

    const confirmV1 = await request(app)
      .post(`/api/farms/${farmId}/boundaries/${v1Id}/confirm`)
      .set('x-user-id', FARMER_A);
    expect(confirmV1.status).toBe(200);
    expect(confirmV1.body.data.farm.currentBoundaryId).toBe(v1Id);
    expect(confirmV1.body.data.farm.status).toBe('active');

    // Create v2 draft
    const v2Res = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({ geometry: VALID_POLYGON_2 });
    const v2Id = v2Res.body.data._id;
    expect(v2Res.body.data.version).toBe(2);
    expect(v2Res.body.data.status).toBe('draft');

    // Verify v1 is still currentBoundaryId and confirmed
    const farmAfterDraft = await request(app)
      .get(`/api/farms/${farmId}`)
      .set('x-user-id', FARMER_A);
    expect(farmAfterDraft.body.data.currentBoundary._id).toBe(v1Id);
    expect(farmAfterDraft.body.data.currentBoundary.status).toBe('confirmed');

    // Draft boundary must not trigger baseline collection
    const draftBaseline = await request(app)
      .post(`/api/farms/${farmId}/baseline-jobs`)
      .set('x-user-id', FARMER_A)
      .send({ boundaryId: v2Id });
    expect(draftBaseline.status).toBe(400);
    expect(draftBaseline.body.error.code).toBe('DRAFT_BOUNDARY_NOT_ELIGIBLE');

    // Now confirm v2
    const confirmV2 = await request(app)
      .post(`/api/farms/${farmId}/boundaries/${v2Id}/confirm`)
      .set('x-user-id', FARMER_A);
    expect(confirmV2.status).toBe(200);
    expect(confirmV2.body.data.farm.currentBoundaryId).toBe(v2Id);
    expect(confirmV2.body.data.boundary.status).toBe('confirmed');

    const v1Check = await FarmBoundary.findById(v1Id).lean();
    expect(v1Check.status).toBe('superseded');
  });

  it('8. Rolls back transaction on failed boundary confirmation', async () => {
    const farmRes = await request(app)
      .post('/api/farms')
      .set('x-user-id', FARMER_A)
      .send({ name: 'Rollback Farm' });
    const farmId = farmRes.body.data._id;

    // Create and confirm v1
    const v1Res = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({ geometry: VALID_POLYGON_1 });
    const v1Id = v1Res.body.data._id;
    await request(app)
      .post(`/api/farms/${farmId}/boundaries/${v1Id}/confirm`)
      .set('x-user-id', FARMER_A);

    // Create v2 draft
    const v2Res = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({ geometry: VALID_POLYGON_2 });
    const v2Id = v2Res.body.data._id;

    // Simulate a failure mid-transaction by mocking Farm.updateOne to fail
    const spy = jest.spyOn(Farm, 'updateOne').mockImplementationOnce(() => {
      throw new Error('Simulated DB write failure');
    });

    const failedConfirm = await request(app)
      .post(`/api/farms/${farmId}/boundaries/${v2Id}/confirm`)
      .set('x-user-id', FARMER_A);

    spy.mockRestore();

    expect(failedConfirm.status).toBe(500);

    // Verify v1 is STILL confirmed and NOT superseded, v2 is STILL draft, farm still points to v1
    const [farmDoc, v1Doc, v2Doc] = await Promise.all([
      Farm.findById(farmId).lean(),
      FarmBoundary.findById(v1Id).lean(),
      FarmBoundary.findById(v2Id).lean(),
    ]);

    expect(String(farmDoc.currentBoundaryId)).toBe(v1Id);
    expect(v1Doc.status).toBe('confirmed');
    expect(v2Doc.status).toBe('draft');
  });

  it('9. Resolves point-in-polygon for single match, multiple matches, no match, and poor GPS accuracy', async () => {
    const farm1 = await request(app)
      .post('/api/farms')
      .set('x-user-id', FARMER_A)
      .send({ name: 'Resolution Farm 1' });
    const b1 = await request(app)
      .post(`/api/farms/${farm1.body.data._id}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({ geometry: VALID_POLYGON_1 });
    await request(app)
      .post(`/api/farms/${farm1.body.data._id}/boundaries/${b1.body.data._id}/confirm`)
      .set('x-user-id', FARMER_A);

    // Single match inside VALID_POLYGON_1
    const singleRes = await request(app)
      .post('/api/farms/resolve-location')
      .set('x-user-id', FARMER_A)
      .send({ latitude: 23.0221, longitude: 72.5711, accuracyMeters: 10 });
    expect(singleRes.status).toBe(200);
    expect(singleRes.body.data.resolution).toBe('SINGLE_MATCH');
    expect(singleRes.body.data.matches).toHaveLength(1);
    expect(singleRes.body.data.poorGpsAccuracy).toBe(false);

    // Add second overlapping farm
    const farm2 = await request(app)
      .post('/api/farms')
      .set('x-user-id', FARMER_A)
      .send({ name: 'Resolution Farm 2' });
    const b2 = await request(app)
      .post(`/api/farms/${farm2.body.data._id}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({ geometry: OVERLAPPING_POLYGON });
    await request(app)
      .post(`/api/farms/${farm2.body.data._id}/boundaries/${b2.body.data._id}/confirm`)
      .set('x-user-id', FARMER_A);

    // Multiple matches at intersection point
    const multiRes = await request(app)
      .post('/api/farms/resolve-location')
      .set('x-user-id', FARMER_A)
      .send({ latitude: 23.0225, longitude: 72.5715, accuracyMeters: 12 });
    expect(multiRes.status).toBe(200);
    expect(multiRes.body.data.resolution).toBe('MULTIPLE_MATCHES');
    expect(multiRes.body.data.matches).toHaveLength(2);

    // No match outside both polygons, with poor GPS accuracy
    const noMatchPoorGps = await request(app)
      .post('/api/farms/resolve-location')
      .set('x-user-id', FARMER_A)
      .send({ latitude: 23.1, longitude: 72.6, accuracyMeters: 250 });
    expect(noMatchPoorGps.status).toBe(200);
    expect(noMatchPoorGps.body.data.resolution).toBe('NO_MATCH');
    expect(noMatchPoorGps.body.data.poorGpsAccuracy).toBe(true);
    expect(noMatchPoorGps.body.data.recommendedAction).toBe('CONFIRM_OR_MANUAL_SELECTION');
  });

  it('10. Keeps historical observations linked to their original boundary version after boundary update', async () => {
    const farmRes = await request(app)
      .post('/api/farms')
      .set('x-user-id', FARMER_A)
      .send({ name: 'Observation History Farm' });
    const farmId = farmRes.body.data._id;

    // Confirm v1
    const v1Res = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({ geometry: VALID_POLYGON_1 });
    const v1Id = v1Res.body.data._id;
    await request(app)
      .post(`/api/farms/${farmId}/boundaries/${v1Id}/confirm`)
      .set('x-user-id', FARMER_A);

    // Record an observation linked to v1
    const obs = await FarmObservation.create({
      farmId: new mongoose.Types.ObjectId(farmId),
      boundaryId: new mongoose.Types.ObjectId(v1Id),
      source: 'sentinel-2',
      observationType: 'ndvi_composite',
      observedAt: new Date('2026-10-01T00:00:00Z'),
      data: { meanNdvi: 0.62 },
    });

    // Confirm v2 boundary
    const v2Res = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', FARMER_A)
      .send({ geometry: VALID_POLYGON_2 });
    const v2Id = v2Res.body.data._id;
    await request(app)
      .post(`/api/farms/${farmId}/boundaries/${v2Id}/confirm`)
      .set('x-user-id', FARMER_A);

    // Verify observation still points to v1, NOT v2
    const obsCheck = await FarmObservation.findById(obs._id).lean();
    expect(String(obsCheck.boundaryId)).toBe(v1Id);

    const farmDetails = await request(app)
      .get(`/api/farms/${farmId}`)
      .set('x-user-id', FARMER_A);
    expect(String(farmDetails.body.data.currentBoundary._id)).toBe(v2Id);
    expect(String(farmDetails.body.data.observations[0].boundaryId)).toBe(v1Id);
  });
});
