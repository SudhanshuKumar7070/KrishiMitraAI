export const appConfig = {
  apiUrl: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api',
  mapTileUrl:
    process.env.NEXT_PUBLIC_MAP_TILE_URL ||
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  mapAttribution:
    process.env.NEXT_PUBLIC_MAP_ATTRIBUTION ||
    'Tiles © Esri — Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP',
  defaultMapCenter: [23.0225, 72.5714] as [number, number],
  defaultMapZoom: 15,
  gpsPoorAccuracyThresholdMeters:
    Number(process.env.NEXT_PUBLIC_GPS_POOR_ACCURACY_THRESHOLD_METERS) || 100,
  gpsNavigationTtlMs: 2 * 60 * 1000,
};
