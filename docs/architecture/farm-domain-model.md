# Farm Domain Model — Krishimitra AI

## 1. Core Domain Principles

1. **Geographical Analysis Area**: A `Farm` is a user-defined geographical analysis area, **not** a legal land ownership or cadastral record.
2. **Overlapping Boundaries Allowed**: Different farms may have overlapping geographical boundaries. Overlapping polygons must never be automatically rejected or merged.
3. **Stable Farm Identity**: Each farm has a stable internal `_id` (`ObjectId`).
4. **Immutable Boundary Versioning**:
   - Every confirmed geometry is stored as a `FarmBoundary` with an incrementing integer `version` (`1, 2, 3...`).
   - Editing a boundary creates a new `draft` document; the current `confirmed` boundary remains untouched until explicit confirmation.
   - Draft boundaries **never** trigger information gathering or baseline collection.
   - Confirming a draft boundary runs inside a MongoDB transaction: previous `confirmed` boundary becomes `superseded`, new boundary becomes `confirmed`, and `farms.currentBoundaryId` is updated atomically.
   - Old boundary versions are never overwritten.
5. **Observation Provenance**: Every `FarmObservation` stores `farmId` and `boundaryId` (the exact boundary version active when the observation was collected). Changing a boundary never mutates or silently reassigns historical observations.
6. **GPS Assisted Discovery**:
   - GPS point-in-polygon (`$geoIntersects`) discovers candidate farms owned by the user; it does not establish exact identity.
   - `0` matches: offer new farm creation.
   - `1` match: suggest that farm (require confirmation if GPS accuracy is poor, e.g. `> 100m`).
   - `> 1` matches: present all matching farms and require the farmer to choose.

## 2. Geospatial & Geometry Rules

- **CRS**: WGS84 (`EPSG:4326`).
- **Format**: GeoJSON `Polygon` with coordinate order `[longitude, latitude]`.
- **Independent Backend Validation** (regardless of frontend Turf.js preview):
  - `type === "Polygon"` with non-empty coordinate rings.
  - Minimum 4 positions per ring; closed ring (`first === last`).
  - Longitude in `[-180, 180]`, latitude in `[-90, 90]`, finite numbers.
  - No self-intersection (validated via `@turf/kinks`).
  - Non-zero area (`>= 1 m²`) and bounded maximum area / vertex count.
  - Authoritative `areaSqMeters` and `perimeterMeters` computed server-side.

## 3. Domain Relationships

```mermaid
erDiagram
    FARM ||--o{ FARM_BOUNDARY : "has versions"
    FARM_BOUNDARY ||--o{ PROVIDER_POLYGON_MAPPING : "maps externally"
    FARM_BOUNDARY ||--o{ FARM_OBSERVATION : "scopes observations"
    FARM ||--o{ INFORMATION_GATHERING_RUN : "triggers"
    FARM_BOUNDARY ||--o{ FARM_INTELLIGENCE_SNAPSHOT : "produces"
    FARM ||--o{ FARM_CROP_CYCLE : "tracks crops"
    FARM_INTELLIGENCE_SNAPSHOT ||--o{ ADVISOR_RECOMMENDATION : "informs"
```
