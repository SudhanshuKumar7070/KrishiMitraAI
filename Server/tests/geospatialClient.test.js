import { jest, describe, it, expect } from '@jest/globals';
import { GeospatialClient } from '../src/clients/geospatial.client.js';
import ApiError from '../src/utils/ApiError.js';

const VALID_POLYGON = {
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

describe('Phase 2 — Node.js to Python GeospatialClient', () => {
  it('1. Sends valid Polygon GeoJSON, propagates X-Request-Id, and returns area/perimeter metadata', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        requestId: 'node-req-1',
        data: {
          valid: true,
          geometryType: 'Polygon',
          areaSqMeters: 11340.5,
          perimeterMeters: 427.1,
          boundingBox: [72.571, 23.022, 72.572, 23.023],
          coordinateReferenceSystem: {
            inputCrs: 'EPSG:4326',
            measurementMethod: 'WGS84 Ellipsoidal Geodesic (PyProj Geod)',
          },
          validationWarnings: [],
        },
      }),
    });

    const client = new GeospatialClient({
      baseUrl: 'http://127.0.0.1:8000',
      timeoutMs: 3000,
      fetchImpl: mockFetch,
    });

    const res = await client.validateGeometry(VALID_POLYGON, 'node-req-1');

    expect(res.success).toBe(true);
    expect(res.data.areaSqMeters).toBe(11340.5);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:8000/api/v1/geometry/validate');
    expect(init.headers['X-Request-Id']).toBe('node-req-1');
  });

  it('2. Maps Python 422 validation error to predictable ApiError', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({
        success: false,
        requestId: 'node-req-2',
        error: {
          code: 'UNCLOSED_RING',
          message: 'Polygon ring 0 is not closed',
        },
      }),
    });

    const client = new GeospatialClient({ fetchImpl: mockFetch });

    await expect(client.validateGeometry(VALID_POLYGON, 'node-req-2')).rejects.toMatchObject({
      statusCode: 422,
      code: 'UNCLOSED_RING',
      message: 'Polygon ring 0 is not closed',
    });
  });

  it('3. Distinguishes HTTP timeout (504 GEOSPATIAL_SERVICE_TIMEOUT)', async () => {
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    const mockFetch = jest.fn().mockRejectedValue(abortErr);

    const client = new GeospatialClient({ timeoutMs: 100, fetchImpl: mockFetch });

    await expect(client.analyzeGeometry(VALID_POLYGON, 'node-req-timeout')).rejects.toMatchObject({
      statusCode: 504,
      code: 'GEOSPATIAL_SERVICE_TIMEOUT',
    });
  });

  it('4. Distinguishes connection failure (503 GEOSPATIAL_SERVICE_UNAVAILABLE)', async () => {
    const connErr = new TypeError('fetch failed');
    const mockFetch = jest.fn().mockRejectedValue(connErr);

    const client = new GeospatialClient({ fetchImpl: mockFetch });

    try {
      await client.checkReadiness('node-req-down');
      throw new Error('Expected rejection');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect(err.statusCode).toBe(503);
      expect(err.code).toBe('GEOSPATIAL_SERVICE_UNAVAILABLE');
    }
  });
});
