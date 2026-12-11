# Database Design — Krishimitra AI (MongoDB)

## 1. Core Database Principles

- **No unbounded embedding**: Observations, runs, and recommendations are never embedded inside `farms`.
- **Append-only observations**: `farm_observations` records are immutable once ingested.
- **Temporal separation**: Store `observedAt` (measurement timestamp from provider) separately from `ingestedAt` (system ingestion timestamp).
- **Provenance & boundary linkage**: Every observation, intelligence snapshot, and recommendation records exact `boundaryId` and `processingVersion`.
- **Externalized large artifacts**: Raw GeoTIFF rasters and processing artifacts live in S3-compatible object storage; MongoDB stores only metadata and object keys/URIs.
- **Transactional integrity**: Boundary confirmation executes inside a MongoDB multi-document transaction with optimistic concurrency checks.
- **Idempotency**: Job creation and observation ingestion use idempotency keys / unique compound indexes to prevent duplicates.

---

## 2. Collection Specifications

### 2.1 `users` *(Deferred — Future Phase)*
- **Status**: Out of scope for Phase 0; documented as a future domain entity only.
- **Responsibility**: Farmer account identity and profile metadata.
- **Main Fields**: `_id`, `name`, `email` / `phone` *(unresolved)*, `createdAt`, `updatedAt`.
- **Indexes / Constraints**: Unique identifier index *(unresolved pending auth design)*.

### 2.2 `farms` *(Implemented in Model 1)*
- **Responsibility**: Represents a user-defined geographical analysis area.
- **Main Fields**: `_id`, `ownerId` (`ObjectId`), `name`, `description`, `currentBoundaryId` (`ObjectId | null`), `status` (`"draft" | "active" | "inactive"`), `createdAt`, `updatedAt`.
- **Relationships**: Owned by `users`; points to active `farm_boundaries` via `currentBoundaryId`.
- **Lifecycle**: Created in `draft`; transitions to `active` upon first boundary confirmation.
- **Indexes**: `{ ownerId: 1, updatedAt: -1 }`.
- **Retention**: Retained indefinitely unless soft-archived (`inactive`).

### 2.3 `farm_boundaries` *(Implemented in Model 1)*
- **Responsibility**: Immutable versioned GeoJSON Polygons for a farm.
- **Main Fields**: `_id`, `farmId`, `version` (`Number`), `geometry` (`{ type: "Polygon", coordinates: [[[Number]]] }`), `areaSqMeters`, `perimeterMeters`, `captureMethod` (`"manual"`), `status` (`"draft" | "confirmed" | "superseded"`), `createdBy`, `confirmedAt`, `createdAt`.
- **Relationships**: Belongs to `farms`.
- **Lifecycle**: Created as `draft`; confirmed via transaction (`confirmed`), while prior confirmed version becomes `superseded`. Never overwritten.
- **Indexes**:
  - `{ farmId: 1, version: 1 }` (**unique**).
  - `{ geometry: "2dsphere" }`.
  - `{ farmId: 1, status: 1 }`.
- **Retention**: Permanent historical retention so past observations remain spatially valid.

### 2.4 `provider_polygon_mappings` *(Implemented in Model 1)*
- **Responsibility**: Decouples internal `farmId`/`boundaryId` from external provider polygon identifiers (e.g., AgroMonitoring polygon API).
- **Main Fields**: `_id`, `farmId`, `boundaryId`, `provider`, `providerAccountId`, `externalPolygonId`, `status` (`"active" | "superseded" | "failed"`), `createdAt`, `updatedAt`.
- **Relationships**: Links `farm_boundaries` to external provider IDs.
- **Indexes**:
  - `{ provider: 1, providerAccountId: 1, externalPolygonId: 1 }` (**unique**).
  - `{ boundaryId: 1, provider: 1 }`.
- **Retention**: Retained for auditability and provider cleanup.

### 2.5 `farm_observations` *(Implemented in Model 1)*
- **Responsibility**: Append-only normalized environmental measurements and derived geospatial statistics.
- **Main Fields**: `_id`, `farmId`, `boundaryId`, `source`, `observationType`, `observedAt`, `ingestedAt`, `data` (units + metrics), `metadata` (S3 artifact keys, cloud cover, spatial coverage — *provider-specific subfields unresolved*), `createdAt`.
- **Relationships**: Scoped to `farms` and exact `farm_boundaries` version.
- **Lifecycle**: Append-only. Never updated or overwritten on boundary edits.
- **Indexes**:
  - `{ farmId: 1, observedAt: -1 }`.
  - `{ farmId: 1, boundaryId: 1, source: 1, observedAt: -1 }`.
  - Deduplication key *(unresolved exact provider scene/timestamp key)* recommended unique compound index once provider payloads are finalized.
- **Retention**: Permanent time-series retention.

### 2.6 `information_gathering_runs` *(Planned)*
- **Responsibility**: Tracks execution state, per-provider statuses, retries, and idempotency for a data collection job.
- **Main Fields**: `_id`, `farmId`, `boundaryId`, `idempotencyKey`, `status` (`PENDING | RUNNING | PARTIAL_SUCCESS | COMPLETED | FAILED | RETRYING`), `providerStatuses` (per-provider state, attempts, error codes, `observedAt` freshness), `processingVersion`, `startedAt`, `completedAt`, `createdAt`.
- **Relationships**: Belongs to `farms` and confirmed `farm_boundaries`.
- **Indexes**: `{ farmId: 1, createdAt: -1 }`, `{ idempotencyKey: 1 }` (**unique**).
- **Retention**: Retained for operational audit and job history.

### 2.7 `farm_intelligence_snapshots` *(Planned)*
- **Responsibility**: Versioned Shared Farm Intelligence context consumed by all four advisors.
- **Main Fields**: `_id`, `farmId`, `boundaryId`, `version`, `gatheringRunId`, `observationIds` (`[ObjectId]`), `soilMetrics`, `vegetationIndices` (NDVI, SAVI, BSI, NDMI), `terrain` (elevation, slope, aspect), `dataFreshness`, `dataQuality`, `sourceProvenance`, `readiness` (per-advisor eligibility flags), `limitations` (`[String]`), `processingVersion`, `generatedAt`, `createdAt`.
- **Relationships**: Derived from `farm_observations` for a `farm_boundaries` version.
- **Indexes**: `{ farmId: 1, boundaryId: 1, version: -1 }` (**unique**), `{ farmId: 1, generatedAt: -1 }`.
- **Retention**: Permanent versioned snapshots for reproducibility.

### 2.8 `farm_crop_cycles` *(Planned)*
- **Responsibility**: Farmer-reported current and historical crops, planting dates, and seasons.
- **Main Fields**: `_id`, `farmId`, `boundaryId`, `cropName`, `cropFamily` *(unresolved taxonomy)*, `season`, `plantedAt`, `harvestedAt`, `isCurrent`, `notes`, `createdAt`, `updatedAt`.
- **Relationships**: Belongs to `farms` (and optionally `farm_boundaries`).
- **Indexes**: `{ farmId: 1, isCurrent: 1 }`, `{ farmId: 1, plantedAt: -1 }`.
- **Retention**: Permanent agricultural history.

### 2.9 `farm_baselines` *(Implemented in Model 1)*
- **Responsibility**: Stores Model 1 baseline job status and summary findings/limitations for a confirmed boundary.
- **Main Fields**: `_id`, `farmId`, `boundaryId`, `version`, `status`, `providers`, `observationIds`, `summary`, `findings`, `limitations`, `processingVersion`, `modelVersion`, `generatedAt`, `createdAt`.
- **Indexes**: `{ farmId: 1, generatedAt: -1 }`, `{ farmId: 1, boundaryId: 1, version: -1 }`.

### 2.10 `advisor_runs` *(Planned)*
- **Responsibility**: Tracks execution, concurrency locks, and idempotency for individual advisor invocations.
- **Main Fields**: `_id`, `farmId`, `advisorType` (`soil_health | companion_planting | crop_rotation | soil_restoration`), `snapshotId`, `dependencyHash`, `status` (`PENDING | RUNNING | COMPLETED | FAILED`), `error`, `startedAt`, `completedAt`, `createdAt`.
- **Indexes**: `{ farmId: 1, advisorType: 1, dependencyHash: 1 }`, partial unique index on active (`PENDING | RUNNING`) runs per `(farmId, advisorType, dependencyHash)` to prevent duplicate simultaneous executions.

### 2.11 `advisor_recommendations` *(Planned)*
- **Responsibility**: Versioned, cacheable outputs produced by each of the four advisors.
- **Main Fields**: `_id`, `farmId`, `boundaryId`, `snapshotId`, `advisorRunId`, `advisorType`, `version`, `dependencyHash`, `inputVersions` (snapshot version, crop cycle IDs, model/prompt version), `deterministicMetrics` (for Soil Health Advisor), `interpretation` / `recommendations`, `limitations`, `generatedAt`, `createdAt`.
- **Indexes**: `{ farmId: 1, advisorType: 1, version: -1 }`, `{ farmId: 1, advisorType: 1, dependencyHash: 1 }`.
- **Retention**: Permanent historical recommendations.
