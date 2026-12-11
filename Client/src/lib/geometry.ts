import area from '@turf/area';
import length from '@turf/length';
import kinks from '@turf/kinks';
import { lineString, polygon } from '@turf/helpers';
import type { GeoJsonPolygon } from '@/types/farm';

export interface GeometryPreviewMetrics {
  areaSqMeters: number;
  areaHectares: number;
  areaAcres: number;
  perimeterMeters: number;
  pointCount: number;
  isClosed: boolean;
  hasSelfIntersection: boolean;
  isNonZeroArea: boolean;
  isValid: boolean;
  validationError: string | null;
}

export function formatArea(areaSqMeters: number): {
  hectares: string;
  acres: string;
  sqMeters: string;
} {
  const ha = areaSqMeters / 10000;
  const acres = areaSqMeters / 4046.8564224;
  return {
    hectares: `${ha.toFixed(2)} ha`,
    acres: `${acres.toFixed(2)} acres`,
    sqMeters: `${Math.round(areaSqMeters).toLocaleString()} m²`,
  };
}

export function formatPerimeter(perimeterMeters: number): string {
  if (perimeterMeters >= 1000) {
    return `${(perimeterMeters / 1000).toFixed(2)} km (${Math.round(perimeterMeters)} m)`;
  }
  return `${Math.round(perimeterMeters).toLocaleString()} m`;
}

export function formatDate(dateString?: string | null): string {
  if (!dateString) return '—';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function evaluatePolygonPreview(geometry: GeoJsonPolygon | null): GeometryPreviewMetrics {
  if (!geometry || geometry.type !== 'Polygon' || !geometry.coordinates?.[0]?.length) {
    return {
      areaSqMeters: 0,
      areaHectares: 0,
      areaAcres: 0,
      perimeterMeters: 0,
      pointCount: 0,
      isClosed: false,
      hasSelfIntersection: false,
      isNonZeroArea: false,
      isValid: false,
      validationError: 'Draw a polygon on the map to outline your farm boundary.',
    };
  }

  const ring = geometry.coordinates[0];
  const first = ring[0];
  const last = ring[ring.length - 1];
  const isClosed =
    ring.length >= 4 &&
    first[0] === last[0] &&
    first[1] === last[1];

  const pointCount = isClosed ? ring.length - 1 : ring.length;

  if (!isClosed) {
    return {
      areaSqMeters: 0,
      areaHectares: 0,
      areaAcres: 0,
      perimeterMeters: 0,
      pointCount,
      isClosed: false,
      hasSelfIntersection: false,
      isNonZeroArea: false,
      isValid: false,
      validationError: 'Polygon ring must be closed.',
    };
  }

  try {
    const feature = polygon(geometry.coordinates);
    const kinkResult = kinks(feature);
    const hasSelfIntersection = Boolean(kinkResult?.features?.length);
    const areaSqMeters = area(feature);
    const perimeterMeters = length(lineString(ring), { units: 'meters' });
    const isNonZeroArea = Number.isFinite(areaSqMeters) && areaSqMeters >= 1;

    let validationError: string | null = null;
    if (hasSelfIntersection) {
      validationError = 'Boundary lines cannot cross each other (self-intersection detected).';
    } else if (!isNonZeroArea) {
      validationError = 'Farm boundary area must be greater than zero.';
    }

    return {
      areaSqMeters,
      areaHectares: areaSqMeters / 10000,
      areaAcres: areaSqMeters / 4046.8564224,
      perimeterMeters,
      pointCount,
      isClosed,
      hasSelfIntersection,
      isNonZeroArea,
      isValid: isClosed && !hasSelfIntersection && isNonZeroArea,
      validationError,
    };
  } catch {
    return {
      areaSqMeters: 0,
      areaHectares: 0,
      areaAcres: 0,
      perimeterMeters: 0,
      pointCount,
      isClosed,
      hasSelfIntersection: false,
      isNonZeroArea: false,
      isValid: false,
      validationError: 'Invalid polygon geometry.',
    };
  }
}

