# Krishimitra AI — Model 1: Farm Baseline

An AI-powered agricultural and permaculture intelligence platform starting with **Model 1: Farm Baseline** — enabling farmers to register geographical analysis areas, manually digitize farm boundaries on satellite imagery, track immutable boundary versions, and prepare environmental baseline collection.

## Architecture Overview

```text
krishimitra-ai/
├── client/                     # Next.js (App Router, TypeScript, Tailwind, Leaflet, Geoman, Turf.js)
├── server/                     # Node.js / Express modular monolith + MongoDB / Mongoose
├── package.json                # Root scripts (concurrently)
└── README.md
```

### Backend Layered Architecture

```text
Route → Controller → Service → Mongoose Model → MongoDB
```

- **Collections**: `farms`, `farm_boundaries` (with `2dsphere` index), `provider_polygon_mappings`, `farm_observations`, `farm_baselines`.
- **Immutable Boundary Lifecycle**: Edits create a new `draft` boundary while keeping the current `confirmed` boundary intact. Explicit confirmation runs inside a MongoDB transaction to mark the prior confirmed boundary `superseded`, mark the new one `confirmed`, and update `farms.currentBoundaryId`.
- **Geospatial Validation**: Server-side GeoJSON Polygon validation (closed ring, coordinate bounds, no self-intersection via `@turf/kinks`, non-zero area, vertex/area limits) and authoritative area/perimeter calculation.
- **Farm Resolution**: `POST /api/farms/resolve-location` uses MongoDB `$geoIntersects` scoped to the authenticated user's confirmed farm boundaries.

## Prerequisites

- **Node.js** `>= 20.x`
- **MongoDB** `>= 6.0` (Replica Set required for MongoDB transactions in development/production)

## Environment Setup

1. **Backend**:
   ```bash
   cp server/.env.example server/.env
   ```
   Configure `MONGODB_URI`, `PORT` (default `5000`), and `CLIENT_URL` (default `http://localhost:3000`).

2. **Frontend**:
   ```bash
   cp client/.env.example client/.env.local
   ```
   Configure `NEXT_PUBLIC_API_URL` (default `http://localhost:5000/api`) and `NEXT_PUBLIC_MAP_TILE_URL` (configurable satellite imagery provider whose terms permit boundary digitization and storage).

## Installation & Running

Install all dependencies from the root:

```bash
npm run install:all
```

Run both frontend and backend concurrently:

```bash
npm run dev
```

Or run them independently:

```bash
# Backend (http://localhost:5000)
npm run dev:server

# Frontend (http://localhost:3000)
npm run dev:client
```

## Running Tests

Run the backend integration test suite (uses `mongodb-memory-server` replica set):

```bash
npm run test:server
```

## Remaining Provider Integration Work

In Model 1, baseline job endpoints (`POST /api/farms/:farmId/baseline-jobs`, `GET /api/farms/:farmId/baselines`, `GET /api/farms/:farmId/baseline-jobs/:jobId`) provide clean contracts and an explicit integration point in `server/src/modules/baselines/baseline.service.js`. External providers (**Sentinel-2**, **AgroMonitoring**, **Copernicus DEM**) are currently marked `unavailable` until provider credentials and ingestion workers are configured.

