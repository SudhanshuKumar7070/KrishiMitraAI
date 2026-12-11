# Component Architecture — Krishimitra AI

## 1. Architectural Style

Krishimitra AI uses a **Modular Monolith** for the primary Node.js application backend, paired with a **dedicated Python Geospatial Processing Service**, **Redis/BullMQ** for background job execution, **MongoDB** for transactional and analytical domain state, and **S3-compatible object storage** for large raster payloads.

- No per-advisor microservices.
- No Kafka, Kubernetes, or LangGraph unless a concrete scale or workflow requirement emerges later.

## 2. Component Responsibilities

### 2.1 Frontend (`client/` — Next.js + React + TypeScript)
- **Responsibilities**:
  - Farm mapping UI (Leaflet + Leaflet-Geoman) with configurable satellite tile provider.
  - Turf.js client-side live area/perimeter previews and basic geometry checks.
  - Farm dashboard, farm list, boundary review, and boundary history views.
  - Information gathering status & data readiness indicators.
  - Soil-health dashboard and the four advisor interfaces.
  - Farmer inputs (e.g., current crop, crop history, season, explicit refresh triggers).
  - Historical recommendation views.
- **Explicit Boundaries**:
  - Must **never** own authoritative farm geometry calculations, soil-health decisions, or direct database/provider calls.

### 2.2 Main Application Backend (`server/` — Node.js + Express.js)
- **Layered Structure**: `Route -> Controller -> Service -> Mongoose Model -> MongoDB`.
- **Modules**:
  - `farms`: Farm CRUD, `$geoIntersects` location resolution, candidate farm selection.
  - `boundaries`: Draft creation, independent server-side geometry validation/measurement, transactional confirmation, immutable versioning.
  - `provider-mappings`: Mapping internal `boundaryId`s to external provider polygon IDs (`provider + providerAccountId + externalPolygonId`).
  - `observations`: Append-only normalized environmental observations.
  - `information-gathering`: Central orchestrator for parallel provider jobs (`information_gathering_runs`).
  - `intelligence`: Shared Farm Intelligence snapshot builder & data readiness evaluator (`farm_intelligence_snapshots`).
  - `baselines` & `crop-cycles`: Baseline summaries and farmer-reported crop cycle records.
  - `advisors`: Central Advisor Orchestrator + four independent advisor modules (`soil-health`, `companion-planting`, `crop-rotation`, `soil-restoration`).
- **Explicit Boundaries**:
  - Routes contain zero business logic.
  - External providers are isolated behind adapter interfaces.

### 2.3 Python Geospatial Service (`geospatial-service/` — Planned)
- **Stack**: Python, FastAPI, Rasterio, GeoPandas, Shapely, NumPy, GDAL.
- **Responsibilities**:
  - Raster ingestion from S3-compatible object storage.
  - Polygon clipping (reprojection/alignment to WGS84 / UTM as required).
  - Zonal statistics over confirmed farm boundaries.
  - Spectral index calculation where input bands exist: NDVI, SAVI, BSI, NDMI.
  - Terrain statistics from Copernicus DEM: elevation, slope, aspect.
  - Spatial coverage, cloud-masking, and quality validation.
- **Explicit Boundaries**:
  - Stateless compute service; does not own MongoDB farm/user state or call LLM APIs.

### 2.4 Information Gathering Model & Provider Adapters
- Coordinates three independent adapters:
  1. **Sentinel-2 / Copernicus Data Space Adapter** (optical imagery & vegetation bands).
  2. **AgroMonitoring Adapter** (weather, soil moisture, satellite polygon sync).
  3. **Copernicus DEM Adapter** (elevation & terrain derivatives).
- Supports **partial success**: failure of one adapter never discards observations from healthy adapters.

### 2.5 Shared Farm Intelligence Layer
- Produces a versioned, read-optimized context (`farm_intelligence_snapshots`) consumed by all four advisors.
- Prevents advisors from repeating external provider calls or recalculating raw raster statistics.

### 2.6 Four Independent Advisor Modules
1. **Soil Health Advisor**: Deterministic soil/vegetation metric calculation + separate AI interpretation, limitations, and versioned assessment.
2. **Companion Planting Advisor**: Combines Shared Farm Intelligence + latest Soil Health assessment + farmer's current crop input.
3. **Crop Rotation Advisor**: Combines soil conditions, current crop, `farm_crop_cycles` history, and season.
4. **Soil Restoration Advisor**: Combines soil conditions and agricultural history to recommend restoration practices, expected benefits, and limitations.
