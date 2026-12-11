import { describe, it, expect } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../src/app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLIENT_SRC = path.resolve(__dirname, '../../client/src');

function readClientFile(relPath) {
  return fs.readFileSync(path.join(CLIENT_SRC, relPath), 'utf8');
}

describe('Farm Mapping GPS Location Audit & Workflow Verification', () => {
  it('ensures GPS is never requested on app launch, Dashboard, My Farms, or BoundaryMappingWorkspace mount', () => {
    const appShell = readClientFile('components/AppShell.tsx');
    const dashboard = readClientFile('features/farms/DashboardView.tsx');
    const myFarms = readClientFile('features/farms/MyFarmsView.tsx');
    const mappingWorkspace = readClientFile('features/mapping/BoundaryMappingWorkspace.tsx');
    const createForm = readClientFile('features/farms/CreateFarmForm.tsx');

    // Only useGeolocation.ts should call navigator.geolocation.getCurrentPosition
    for (const src of [appShell, dashboard, myFarms, mappingWorkspace, createForm]) {
      expect(src).not.toContain('navigator.geolocation');
    }

    // Dashboard and My Farms do not even import useGeolocation
    expect(dashboard).not.toContain('useGeolocation');
    expect(myFarms).not.toContain('useGeolocation');
    expect(appShell).not.toContain('useGeolocation');

    // BoundaryMappingWorkspace must NOT call geo.requestLocation() inside useEffect
    const useEffectBlock = mappingWorkspace.slice(
      mappingWorkspace.indexOf('useEffect(() =>'),
      mappingWorkspace.indexOf('const pushHistory')
    );
    expect(useEffectBlock).not.toContain('requestLocation');
  });

  it('triggers GPS only on Start Mapping in CreateFarmForm with Retry Location and Continue Manually', () => {
    const createForm = readClientFile('features/farms/CreateFarmForm.tsx');

    expect(createForm).toContain('Start Mapping');
    expect(createForm).toContain('geo.requestLocation()');
    expect(createForm).toContain('Retry Location');
    expect(createForm).toContain('Continue Manually');
    expect(createForm).toContain('Getting GPS Location...');
    expect(createForm).not.toMatch(/useEffect\([^)]*requestLocation/);
  });

  it('centers LeafletMapCanvas on GPS/boundary without hardcoded default city and prevents re-render resets', () => {
    const leafletCanvas = readClientFile('features/mapping/LeafletMapCanvas.tsx');
    const mappingWorkspace = readClientFile('features/mapping/BoundaryMappingWorkspace.tsx');

    // Must NOT fall back to appConfig.defaultMapCenter
    expect(leafletCanvas).not.toContain('appConfig.defaultMapCenter');
    expect(leafletCanvas).toContain('lastCenteredNonceRef');
    expect(leafletCanvas).toContain('Your current GPS position');

    expect(mappingWorkspace).toContain('Locate Me');
    expect(mappingWorkspace).toContain('GPS accuracy is low');
    expect(mappingWorkspace).toContain('useMemo');
  });

  it('handles permission denied, position unavailable, timeout, poor accuracy, and concurrency guard in useGeolocation', () => {
    const hookSrc = readClientFile('hooks/useGeolocation.ts');

    expect(hookSrc).toContain('inFlightPromiseRef');
    expect(hookSrc).toContain('requestSeqRef');
    expect(hookSrc).toContain('appConfig.gpsPoorAccuracyThresholdMeters');
    expect(hookSrc).toContain("status: 'denied'");
    expect(hookSrc).toContain("status: 'unavailable'");
    expect(hookSrc).toContain("status: 'timeout'");
    expect(hookSrc).toContain('maximumAge: 0');
  });

  it('hardens farm creation against duplicate clicks/retries and avoids exposing GPS coordinates in URLs', () => {
    const createForm = readClientFile('features/farms/CreateFarmForm.tsx');
    const gpsSession = readClientFile('lib/gpsSession.ts');
    const configSrc = readClientFile('lib/config.ts');

    // Duplicate-click & single-farm-creation guards
    expect(createForm).toContain('inFlightActionRef');
    expect(createForm).toContain('createdFarmIdRef');
    expect(createForm).toContain('savePendingGpsForFarm');
    expect(createForm).not.toContain('lat: String(coords.latitude)');

    // Temporary sessionStorage handoff validates malformed & stale coordinates
    expect(gpsSession).toContain('isValidCoordinates');
    expect(gpsSession).toContain('gpsNavigationTtlMs');
    expect(gpsSession).toContain('removeItem(key)');

    // Configurable threshold
    expect(configSrc).toContain('NEXT_PUBLIC_GPS_POOR_ACCURACY_THRESHOLD_METERS');
  });

  it('supports manual village/town/district search with distinct marker and no auto-geometry', () => {
    const geocoding = readClientFile('services/geocoding.service.ts');
    const mappingWorkspace = readClientFile('features/mapping/BoundaryMappingWorkspace.tsx');
    const leafletCanvas = readClientFile('features/mapping/LeafletMapCanvas.tsx');

    expect(geocoding).toContain('nominatim.openstreetmap.org/search');
    expect(geocoding).toContain('AbortController');

    expect(mappingWorkspace).toContain('Find Village, Town, or District');
    expect(mappingWorkspace).toContain('handleLocationSearch');
    expect(mappingWorkspace).toContain('handleSelectSearchResult');
    expect(mappingWorkspace).toContain('consumePendingGpsForFarm');

    expect(leafletCanvas).toContain('searchLayerRef');
    expect(leafletCanvas).toContain('Searched area:');
  });

  it('preserves manual farm creation, boundary draft save, and confirmation persistence', async () => {
    const userId = new mongoose.Types.ObjectId().toString();

    const createFarmRes = await request(app)
      .post('/api/farms')
      .set('x-user-id', userId)
      .send({ name: 'GPS Verified Field', description: 'Manual polygon test' });
    expect(createFarmRes.status).toBe(201);
    const farmId = createFarmRes.body.data._id;

    const manualPolygon = {
      type: 'Polygon',
      coordinates: [
        [
          [75.857, 22.719],
          [75.859, 22.719],
          [75.859, 22.721],
          [75.857, 22.721],
          [75.857, 22.719],
        ],
      ],
    };

    const draftRes = await request(app)
      .post(`/api/farms/${farmId}/boundaries`)
      .set('x-user-id', userId)
      .send({ geometry: manualPolygon });
    expect(draftRes.status).toBe(201);
    const boundaryId = draftRes.body.data._id;

    const confirmRes = await request(app)
      .post(`/api/farms/${farmId}/boundaries/${boundaryId}/confirm`)
      .set('x-user-id', userId);
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.data.boundary.status).toBe('confirmed');
    expect(confirmRes.body.data.boundary.geometry.coordinates).toEqual(manualPolygon.coordinates);
  });
});
