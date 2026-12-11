# System Overview — Krishimitra AI

## 1. Purpose & Product Vision

**Krishimitra AI** is an agentic permaculture support platform designed to help farmers understand their land, track historical environmental intelligence, and receive actionable, evidence-based recommendations from four specialized advisor agents.

Unlike generic agricultural dashboards, Krishimitra AI separates **deterministic geospatial & environmental data engineering** from **AI-assisted interpretation and advisory**, ensuring:

- Authoritative farm geometry and area/perimeter calculations live on the backend.
- Historical observations and boundary versions are immutable and traceable.
- Environmental data collection supports partial provider success without discarding valid data.
- Four specialized advisor agents operate over a **Shared Farm Intelligence** snapshot using a cache-first orchestration policy.

## 2. Existing Repository Assessment (Baseline State)

As of Phase 0, the repository already contains the **Model 1: Farm Baseline** foundation:

- **Frontend (`client/`)**: Next.js 14 (App Router, TypeScript, Tailwind CSS), Leaflet, React-Leaflet, `@geoman-io/leaflet-geoman-free`, Turf.js, Axios, React Hook Form + Zod, and Lucide icons. Implements 7 screens (Dashboard, My Farms, Create Farm, Farm Boundary Mapping, Boundary Review & Confirmation, Farm Details, Baseline Processing).
- **Backend (`server/`)**: Node.js 20 (ES Modules), Express.js, Mongoose, Zod, Pino structured logging, Helmet, CORS, and rate limiting. Implements `farms`, `farm_boundaries` (with `2dsphere` index and MongoDB transactional confirmation), `provider_polygon_mappings`, `farm_observations`, and `farm_baselines` (stubbed provider status contract).
- **Tests**: 10 Jest + Supertest + `mongodb-memory-server` integration tests covering farm CRUD, ownership scoping, geometry validation, overlapping polygons, transactional boundary lifecycle, rollback, `$geoIntersects` resolution, and historical observation linkage.

### Identified Gaps to Target Architecture
- **Python Geospatial Service**: Not yet created (planned FastAPI + Rasterio + GeoPandas + Shapely + NumPy + GDAL).
- **Background Processing**: Redis + BullMQ job queues not yet provisioned.
- **Object Storage**: S3-compatible bucket for large raster files and processing artifacts not yet provisioned.
- **External Provider Adapters**: Sentinel-2 / Copernicus Data Space, AgroMonitoring, and Copernicus DEM adapters are currently stubbed as `unavailable`.
- **Shared Farm Intelligence & Advisor Orchestrator**: `farm_intelligence_snapshots`, `information_gathering_runs`, `farm_crop_cycles`, `advisor_runs`, and `advisor_recommendations` are not yet implemented.
- **Authentication**: Deferred; `server/src/middlewares/auth.middleware.js` currently uses a development `x-user-id` header fallback.

## 3. High-Level System Architecture

```mermaid
flowchart TD
    Farmer["Farmer (Browser / Mobile Web)"] --> NextJS["Frontend: Next.js + Leaflet + Geoman"]
    NextJS -->|REST / JSON| NodeAPI["Main Backend: Node.js + Express (Modular Monolith)"]

    NodeAPI --> MongoDB[("MongoDB (Domain, Observations, Intelligence, Recommendations)")]
    NodeAPI --> Redis[("Redis + BullMQ (Async Job Queue)")]

    Redis --> Worker["Information Gathering & Advisor Workers (Node.js)"]
    Worker --> Providers["External Data Providers: Sentinel-2, AgroMonitoring, Copernicus DEM"]
    Worker -->|Raster & Geometry Jobs| PyGeo["Python Geospatial Service (FastAPI + GDAL/Rasterio)"]

    PyGeo --> S3[("S3-Compatible Object Storage (Rasters & Artifacts)")]
    Worker --> S3
    Worker --> MongoDB
```

## 4. Core End-to-End User Journey

1. Farmer opens Krishimitra AI and maps their farm using GPS assistance and satellite imagery.
2. Farmer manually draws and confirms the farm boundary (GeoJSON Polygon, `[longitude, latitude]`).
3. System resolves candidate existing farms via MongoDB `$geoIntersects` or creates a new farm record.
4. Confirming a boundary creates an immutable boundary version and unlocks information gathering.
5. Information Gathering Orchestrator dispatches parallel collection jobs across Sentinel-2, AgroMonitoring, and Copernicus DEM.
6. Raw rasters are stored in S3-compatible object storage; Python Geospatial Service clips polygons and computes zonal statistics and indices (NDVI, SAVI, BSI, NDMI, slope, aspect).
7. Validated, normalized observations are appended to `farm_observations` linked to the exact boundary version.
8. A versioned **Shared Farm Intelligence** snapshot is generated and evaluated for data readiness.
9. The four advisor interfaces (Soil Health, Companion Planting, Crop Rotation, Soil Restoration) become available based on data readiness.
10. Selecting an advisor triggers the cache-first **Advisor Orchestrator**, returning a valid cached recommendation or executing the advisor module to persist a new versioned recommendation.
