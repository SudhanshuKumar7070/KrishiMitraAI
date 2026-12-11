# ADR-002: Geospatial Processing & Boundary Validation Strategy

## Status
Accepted

## Context
Farm boundaries are drawn manually by farmers on satellite imagery in the browser, but measurements and spatial queries must be authoritative, legally neutral, and compatible with downstream satellite raster clipping.

## Decision
1. Use **Leaflet + Leaflet-Geoman + Turf.js** on the frontend with a **configurable satellite tile provider** (explicitly avoiding Google Maps/Earth imagery tracing).
2. Store all boundaries as **GeoJSON Polygon** in WGS84 (`[longitude, latitude]`).
3. Perform **independent server-side validation and area/perimeter calculation** in Node.js (`@turf/*`).
4. Delegate heavy raster clipping, zonal statistics, spectral indices (NDVI, SAVI, BSI, NDMI), and DEM slope/aspect to the **Python FastAPI service** (Rasterio, GeoPandas, Shapely, NumPy, GDAL).

## Alternatives Considered
1. **Trusting Frontend Turf.js Measurements**: Vulnerable to tampering or client rounding discrepancies.
2. **Running GDAL via Node.js Child Processes**: Fragile binary wrapping and poor ergonomics compared to native Python scientific GIS libraries.

## Trade-offs
- **Pros**: Authoritative geometry integrity, clean separation of lightweight vector validation (Node.js) from heavy raster compute (Python).
- **Cons**: Slight duplication of Turf.js validation logic between client preview and server authority.

## Consequences
- Frontend Turf.js metrics are labeled as previews; server-calculated `areaSqMeters` and `perimeterMeters` are authoritative.
- Overlapping polygons across different farms are explicitly permitted and never auto-merged.
