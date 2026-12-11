import turfArea from '@turf/area';
import turfLength from '@turf/length';
import turfKinks from '@turf/kinks';
import { polygon as turfPolygon, lineString as turfLineString } from '@turf/helpers';
import ApiError from './ApiError.js';

export const MAX_VERTICES = 5000;
export const MIN_AREA_SQ_METERS = 1;
export const MAX_AREA_SQ_METERS = 100_000_000; // 10,000 hectares

/**
 * Validates a GeoJSON Polygon and computes authoritative area (sq m) and perimeter (m).
 * Throws ApiError(400) if any geospatial rule fails.
 */
export function validateAndMeasurePolygon(geometry) {
  if (!geometry || typeof geometry !== 'object') {
    throw new ApiError(400, 'Geometry object is required', 'INVALID_GEOMETRY');
  }

  if (geometry.type !== 'Polygon') {
    throw new ApiError(400, 'Geometry type must be "Polygon"', 'INVALID_GEOMETRY_TYPE');
  }

  if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) {
    throw new ApiError(
      400,
      'Polygon coordinates must be a non-empty array of rings',
      'INVALID_COORDINATES'
    );
  }

  let totalVertices = 0;

  for (let ringIdx = 0; ringIdx < geometry.coordinates.length; ringIdx += 1) {
    const ring = geometry.coordinates[ringIdx];
    if (!Array.isArray(ring) || ring.length < 4) {
      throw new ApiError(
        400,
        `Polygon ring ${ringIdx} must contain at least 4 coordinate positions`,
        'INVALID_RING_LENGTH'
      );
    }

    totalVertices += ring.length;
    if (totalVertices > MAX_VERTICES) {
      throw new ApiError(
        400,
        `Polygon exceeds maximum allowed vertex count (${MAX_VERTICES})`,
        'TOO_MANY_VERTICES'
      );
    }

    for (let ptIdx = 0; ptIdx < ring.length; ptIdx += 1) {
      const point = ring[ptIdx];
      if (!Array.isArray(point) || point.length < 2) {
        throw new ApiError(
          400,
          `Invalid coordinate at ring ${ringIdx}, index ${ptIdx}`,
          'INVALID_COORDINATE'
        );
      }

      const [lng, lat] = point;
      if (
        typeof lng !== 'number' ||
        typeof lat !== 'number' ||
        !Number.isFinite(lng) ||
        !Number.isFinite(lat)
      ) {
        throw new ApiError(
          400,
          `Coordinate values must be finite numbers at ring ${ringIdx}, index ${ptIdx}`,
          'INVALID_COORDINATE_VALUE'
        );
      }

      if (lng < -180 || lng > 180) {
        throw new ApiError(
          400,
          `Longitude ${lng} out of valid range [-180, 180]`,
          'LONGITUDE_OUT_OF_RANGE'
        );
      }

      if (lat < -90 || lat > 90) {
        throw new ApiError(
          400,
          `Latitude ${lat} out of valid range [-90, 90]`,
          'LATITUDE_OUT_OF_RANGE'
        );
      }
    }

    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      throw new ApiError(
        400,
        `Polygon ring ${ringIdx} must be closed (first and last coordinates must match)`,
        'UNCLOSED_RING'
      );
    }
  }

  let feature;
  try {
    feature = turfPolygon(geometry.coordinates);
  } catch (err) {
    throw new ApiError(400, `Malformed GeoJSON polygon: ${err.message}`, 'MALFORMED_POLYGON');
  }

  const kinks = turfKinks(feature);
  if (kinks && kinks.features && kinks.features.length > 0) {
    throw new ApiError(
      400,
      'Polygon boundary must not self-intersect',
      'SELF_INTERSECTING_POLYGON'
    );
  }

  const areaSqMeters = turfArea(feature);
  if (!Number.isFinite(areaSqMeters) || areaSqMeters < MIN_AREA_SQ_METERS) {
    throw new ApiError(400, 'Polygon area must be greater than zero', 'ZERO_AREA_POLYGON');
  }

  if (areaSqMeters > MAX_AREA_SQ_METERS) {
    throw new ApiError(
      400,
      `Polygon area exceeds maximum supported limit (${MAX_AREA_SQ_METERS} sq m)`,
      'AREA_EXCEEDS_LIMIT'
    );
  }

  const exteriorRing = geometry.coordinates[0];
  const perimeterMeters = turfLength(turfLineString(exteriorRing), { units: 'meters' });

  return {
    areaSqMeters: Number(areaSqMeters.toFixed(2)),
    perimeterMeters: Number(perimeterMeters.toFixed(2)),
  };
}
