# Krishimitra AI

An **Agentic Permaculture & Farm Intelligence Platform** that helps farmers map their land boundaries on satellite imagery, gather multi-source environmental data, generate versioned Shared Farm Intelligence snapshots, and receive evidence-grounded recommendations from four specialized AI advisors.

---

## Architecture Overview

```text
krishimitra-ai/
├── client/                     # Next.js 14 (App Router, TypeScript, Tailwind CSS, shadcn/ui, Leaflet)
├── server/                     # Node.js 20 / Express API, BullMQ workers, MongoDB, Multi-Provider LLM Gateway
├── geospatial-service/         # Python FastAPI service (Rasterio, GeoPandas, Shapely, NumPy, S3/MinIO)
├── package.json                # Root scripts (concurrently)
└── README.md
```

### Core Capabilities

1. **Farm Mapping & Immutable Boundaries**
   - Guided 3-step farm creation (**Farm Information → Map Your Farm → Review & Confirm**).
   - GPS positioning triggered explicitly on **Start Mapping** (with **Retry Location**, **Continue Manually**, and **Nominatim** village/town/district search).
   - Manual GeoJSON Polygon digitization (`[longitude, latitude]` WGS84), Turf.js live area/perimeter preview, and transactional boundary versioning (`draft` → `confirmed`, marking prior versions `superseded`).

2. **Asynchronous Information Gathering & Raster Storage**
   - **Redis + BullMQ** background queues (`information-gathering`, `intelligence-processing`) executed by `server/src/worker.js`.
   - External provider integrations:
     - **Sentinel-2** (Copernicus Data Space OAuth + STAC + Process API)
     - **AgroMonitoring** (modelled soil moisture & surface/10cm temperature)
     - **Copernicus DEM** (`COPERNICUS_30` / `COPERNICUS_90` elevation)
   - Raster GeoTIFFs are streamed to **MinIO / S3-compatible object storage**; MongoDB stores metadata and checksums (`RasterArtifact`), never raw binaries.

3. **Python Geospatial Service & Shared Farm Intelligence**
   - FastAPI service (`geospatial-service/`) computes zonal statistics inside confirmed farm polygons:
     - **Vegetation**: `NDVI`, `SAVI`, `BSI`, `NDMI` (with NoData/coverage checks)
     - **Terrain**: `Elevation` and buffered **Slope** + `Aspect`
   - Produces immutable, versioned `FarmIntelligenceSnapshot` records with explicit `measured`, `provider_observation`, `derived`, and `modelled` data-type provenance.

4. **Four Specialized Permaculture Advisors**
   - **Soil Health Advisor**: Interprets Farm Intelligence indicators without fabricating lab NPK, pH, or organic carbon.
   - **Companion Planting Advisor**: Evaluates primary crop + curated KB (`companionPlanting.kb.json`) + farm context.
   - **Crop Rotation Advisor**: Evaluates farmer-reported `FarmCropCycle` history (`active` / `harvested` vs `planned`), season, and `cropRotation.kb.json`.
   - **Soil Restoration Advisor**: Recommends practices from `soilRestoration.kb.json` grounded in Farm Intelligence and Soil Health.
   - Powered by a **Multi-Provider LLM Gateway** (OpenRouter primary + direct Google Gemini fallback) with Zod schema validation, domain guardrails, dependency-hash caching, and farmer-friendly presentation (**English / हिन्दी** UI toggle).

---

## Prerequisites

- **Node.js** `>= 20.x`
- **Python** `>= 3.11` (with `geospatial-service/.venv`)
- **MongoDB** `>= 6.0` (Replica Set for transactions)
- **Redis** `>= 7.0` (on port `6379`)
- **MinIO** (or S3-compatible object storage on port `9000`)

---

## Environment Setup

1. **Backend (`server/.env`)**:
   ```bash
   cp server/.env.example server/.env
   ```
   Configure `MONGODB_URI`, `REDIS_URL` / `REDIS_HOST`, `GEOSPATIAL_SERVICE_URL` (`http://127.0.0.1:8000`), `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `CDSE_CLIENT_ID`, `CDSE_CLIENT_SECRET`, and `AGROMONITORING_API_KEY`.

2. **Geospatial Service (`geospatial-service/.env`)**:
   ```bash
   cp geospatial-service/.env.example geospatial-service/.env
   ```
   Configure S3/MinIO endpoint, bucket, and credentials.

3. **Frontend (`client/.env.local`)**:
   ```bash
   cp client/.env.example client/.env.local
   ```
   Configure `NEXT_PUBLIC_API_URL` (default `http://localhost:5000/api`).

---

## Installation & Running

Install Node dependencies:

```bash
npm run install:all
```

Run all services in development:

```bash
# 1. API Server (http://localhost:5000)
npm run dev:server

# 2. BullMQ Background Worker
npm --prefix server run worker

# 3. Python Geospatial Service (http://127.0.0.1:8000)
./geospatial-service/.venv/Scripts/python.exe -m uvicorn app.main:app --app-dir geospatial-service --host 127.0.0.1 --port 8000

# 4. Frontend (http://localhost:3000)
npm run dev:client
```

---

## Running Tests

```bash
# Backend Jest suite (uses mongodb-memory-server replica set)
npm run test:server

# Python geospatial pytest suite
./geospatial-service/.venv/Scripts/python.exe -m pytest geospatial-service/tests

# Frontend TypeScript & ESLint checks
npx --prefix client tsc -p client/tsconfig.json --noEmit
npm --prefix client run lint
```
