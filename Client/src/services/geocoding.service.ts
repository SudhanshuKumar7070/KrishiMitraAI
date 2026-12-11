export interface GeocodingResult {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
  placeType?: string;
}

const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';

/**
 * Searches village, town, district, or city names via OpenStreetMap Nominatim.
 * Triggered only on explicit user search actions (respects Nominatim usage policy).
 */
export async function searchLocations(
  query: string,
  {
    limit = 5,
    timeoutMs = 8000,
    fetchImpl = fetch,
  }: {
    limit?: number;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<GeocodingResult[]> {
  const trimmed = String(query || '').trim();
  if (trimmed.length < 2) {
    return [];
  }

  const params = new URLSearchParams({
    format: 'jsonv2',
    q: trimmed,
    limit: String(limit),
    addressdetails: '1',
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(`${NOMINATIM_SEARCH_URL}?${params.toString()}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`Location search failed (${res.status}). Please try again.`);
    }

    const raw = (await res.json()) as Array<{
      place_id?: number | string;
      display_name?: string;
      lat?: string;
      lon?: string;
      type?: string;
    }>;

    if (!Array.isArray(raw)) {
      return [];
    }

    const results: GeocodingResult[] = [];
    for (let idx = 0; idx < raw.length; idx += 1) {
      const item = raw[idx];
      const latitude = Number(item.lat);
      const longitude = Number(item.lon);
      if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180
      ) {
        continue;
      }
      results.push({
        id: String(item.place_id ?? idx),
        label: String(item.display_name || trimmed),
        latitude,
        longitude,
        placeType: item.type,
      });
    }
    return results;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Location search timed out. Please try again or pan the map manually.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
