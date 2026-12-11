import { appConfig } from './config';

export interface PendingGpsPayload {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  acquiredAt: number;
}

const STORAGE_PREFIX = 'km_gps_nav_';

export function isValidCoordinates(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function savePendingGpsForFarm(
  farmId: string,
  coords: { latitude: number; longitude: number; accuracyMeters: number | null }
): void {
  if (typeof window === 'undefined' || !farmId || !isValidCoordinates(coords.latitude, coords.longitude)) {
    return;
  }
  try {
    const payload: PendingGpsPayload = {
      latitude: coords.latitude,
      longitude: coords.longitude,
      accuracyMeters: coords.accuracyMeters,
      acquiredAt: Date.now(),
    };
    window.sessionStorage.setItem(`${STORAGE_PREFIX}${farmId}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota/private mode errors; map remains usable manually
  }
}

export function consumePendingGpsForFarm(
  farmId: string,
  nowMs = Date.now()
): PendingGpsPayload | null {
  if (typeof window === 'undefined' || !farmId) {
    return null;
  }
  const key = `${STORAGE_PREFIX}${farmId}`;
  try {
    const raw = window.sessionStorage.getItem(key);
    window.sessionStorage.removeItem(key);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<PendingGpsPayload>;
    if (!isValidCoordinates(parsed?.latitude, parsed?.longitude)) {
      return null;
    }
    if (
      typeof parsed.acquiredAt !== 'number' ||
      !Number.isFinite(parsed.acquiredAt) ||
      nowMs - parsed.acquiredAt > appConfig.gpsNavigationTtlMs ||
      nowMs < parsed.acquiredAt - 5000
    ) {
      return null;
    }

    return {
      latitude: parsed.latitude as number,
      longitude: parsed.longitude as number,
      accuracyMeters:
        typeof parsed.accuracyMeters === 'number' && Number.isFinite(parsed.accuracyMeters)
          ? parsed.accuracyMeters
          : null,
      acquiredAt: parsed.acquiredAt,
    };
  } catch {
    return null;
  }
}
