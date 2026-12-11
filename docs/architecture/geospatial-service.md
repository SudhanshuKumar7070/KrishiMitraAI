# Python Geospatial Service Architecture — Krishimitra AI

## 1. Service Responsibility

`geospatial-service/` is a dedicated, stateless **Python FastAPI** microservice responsible for authoritative geospatial geometry validation, coordinate reference system (CRS) handling, and (in future phases) raster processing, polygon clipping, zonal statistics, spectral indices, and DEM terrain derivatives.

### Node.js vs Python Separation
- **Node.js Backend (`server/`)**: Owns farm/boundary persistence, MongoDB transactions, BullMQ orchestration, and API contracts. Communicates with Python via [geospatial.client.js](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/clients/geospatial.client.js).
- **Python Service (`geospatial-service/`)**: Owns scientific GIS computation (Shapely, PyProj, GeoPandas, Rasterio, NumPy). Never accesses MongoDB or LLM APIs directly.

## 2. GeoJSON & Request Contract

- **Accepted Format**: `{ "geometry": { "type": "Polygon", "coordinates": [[[lng, lat], ...]] } }`
- **CRS & Coordinate Order**: WGS84 (`EPSG:4326`) with `[longitude, latitude]`.
- **Rejected Inputs**: `Feature`, `FeatureCollection`, non-`Polygon` types (`Point`, `LineString`, `MultiPolygon`), unclosed rings, self-intersecting rings, out-of-range coordinates, zero-area polygons, and geometries exceeding `MAX_VERTICES` (5000) or `MAX_AREA_SQ_METERS` (100,000,000 m²).

## 3. CRS & Measurement Strategy

- **Why not raw degrees?** Computing area/perimeter in raw WGS84 degrees is mathematically meaningless.
- **Why not a single fixed UTM zone?** A single UTM zone distorts farms located in other longitudes and creates discontinuities near 6° UTM zone boundaries.
- **Selected Strategy**:
  1. Compute authoritative `areaSqMeters` (`m²`) and `perimeterMeters` (`m`) using **WGS84 Ellipsoidal Geodesic** calculations (`pyproj.Geod(ellps="WGS84").geometry_area_perimeter`), which is globally accurate across all latitudes and zone boundaries.
  2. Compute the centroid's **recommended local UTM EPSG code** (`EPSG:326xx` / `EPSG:327xx`) for future raster alignment, and emit a warning if the polygon spans across a UTM zone boundary (`crossesUtmZoneBoundary: true`).

## 4. API Endpoints

- `GET /health/live` — Process liveness.
- `GET /health/ready` — Verifies PyProj/PROJ geospatial engine initialization (`503` on failure).
- `POST /api/v1/geometry/validate` — Validates GeoJSON Polygon and returns measurements, bounding box, CRS metadata, units, warnings, and `requestId`.
- `POST /api/v1/geometry/analyze` — Currently performs deterministic geometry validation & metadata analysis (raster analysis deferred to Phase 3).

### Standard Response Envelope
- **Success**: `{ "success": true, "data": { ... }, "requestId": "..." }`
- **Error**: `{ "success": false, "error": { "code": "...", "message": "...", "details": ... }, "requestId": "..." }`

## 5. Error Handling, Timeouts & Network Boundaries

- **Node-to-Python Client**: Configured via `GEOSPATIAL_SERVICE_URL` and `GEOSPATIAL_SERVICE_TIMEOUT_MS` (default `5000ms`), propagating `X-Request-Id` and distinguishing `504` timeouts, `503` connection failures, `4xx` validation errors, and `502` upstream errors.
- **Deployment Boundary**: The Python service is an **internal service** and must be protected behind private VPC/network isolation or an internal service boundary in shared deployments — never exposed publicly without authentication.

## 6. Known Limitations

- Raster processing (Sentinel-2, Copernicus DEM, NDVI/SAVI/BSI/NDMI) is not yet implemented in Phase 2 despite `rasterio` being included in `requirements.txt`.
- Authentication/service-to-service tokens are deferred to Phase 5.
