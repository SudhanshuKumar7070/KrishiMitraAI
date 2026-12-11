# Information Gathering Pipeline — Krishimitra AI

## 1. Execution Pipeline

```text
Farm mapping (manual GeoJSON Polygon)
    │
Farm identification ($geoIntersects / create farm)
    │
Boundary confirmation (MongoDB transaction -> confirmed boundary)
    │
Information gathering job (BullMQ / Redis)
    │
Parallel provider integrations (Sentinel-2 | AgroMonitoring | Copernicus DEM)
    │
Observation ingestion (raw rasters -> S3; metadata -> MongoDB)
    │
Python geospatial processing (FastAPI: clip, zonal stats, indices, terrain)
    │
Validation and normalization
    │
Farm Intelligence snapshot (farm_intelligence_snapshots)
    │
Data readiness assessment
    │
Advisor dashboard availability
```

## 2. Job States

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> RUNNING : Worker picks up job
    RUNNING --> COMPLETED : All 3 providers succeeded
    RUNNING --> PARTIAL_SUCCESS : >=1 provider succeeded, >=1 failed/unavailable
    RUNNING --> RETRYING : Transient failure, retry budget remaining
    RETRYING --> RUNNING : Backoff elapsed
    RUNNING --> FAILED : All providers failed & retries exhausted
    RETRYING --> FAILED : Retries exhausted
```

- `PENDING`: Job persisted in `information_gathering_runs` and queued in BullMQ.
- `RUNNING`: Worker actively executing provider adapters and geospatial tasks.
- `PARTIAL_SUCCESS`: At least one provider yielded valid normalized observations while another failed or had no usable data.
- `COMPLETED`: All configured providers completed and snapshot was generated.
- `RETRYING`: Transient network/rate-limit failure; scheduled for exponential backoff retry.
- `FAILED`: Terminal failure across all providers after retry exhaustion.

## 3. Operational Policies

### 3.1 Retry Strategy & Timeout Handling
- **Per-Adapter Isolation**: Each provider adapter has independent HTTP/SDK timeouts and retry policies (exponential backoff with jitter via BullMQ).
- **Non-blocking Partial Failure**: A timeout or 5xx from Sentinel-2 or AgroMonitoring marks only that provider sub-status as failed; healthy providers proceed to normalization and snapshot generation.
- **Unresolved Quotas**: Exact rate limits, polling intervals, and timeout durations per provider are **unresolved** until provider accounts and API tiers are provisioned.

### 3.2 Idempotency & Duplicate Prevention
- **Job Creation**: `POST` job creation accepts/derives an `idempotencyKey` (e.g., `farmId + boundaryId + timeWindowBucket`) so duplicate clicks or retries do not spawn redundant jobs.
- **Observation Ingestion**: Before appending to `farm_observations`, the ingestion service checks provider scene/acquisition identifiers (`source + boundaryId + observationType + observedAt`) to avoid duplicate observations when a provider returns previously ingested data.

### 3.3 Provider Data Freshness & Real-World Constraints
- **No Guaranteed New Data**: A job execution may find no new observations (e.g., Sentinel-2 cloud cover exceeds threshold, or Copernicus DEM static elevation is already cached for the boundary).
- **No Fixed Imagery SLA**: The system never promises that Sentinel-2 will always deliver cloud-free optical imagery on a fixed schedule; cloud coverage and spatial coverage metrics are recorded in `dataQuality` and `limitations`.
- **Processing Versioning**: Every observation and intelligence snapshot records `processingVersion` (e.g., `geo-v1.0`) so future algorithm upgrades can be distinguished from historical runs.

### 3.4 Job Status Retrieval
- Frontend polls `GET /api/farms/:farmId/baseline-jobs/:jobId` (and future `information-gathering-runs/:runId`) to display per-provider progress, partial completion notices, and honest unavailability messages.

## 4. Phase 4 Provider Integrations (Implemented MVP)

1. **Sentinel-2 (`Sentinel2Provider`)**:
   - Acquires OAuth2 `client_credentials` token from CDSE (`CDSE_TOKEN_URL`).
   - Searches `sentinel-2-l2a` via STAC (`CDSE_STAC_SEARCH_URL`) using the confirmed polygon and `SENTINEL2_MAX_CLOUD_COVER` / `SENTINEL2_LOOKBACK_DAYS`.
   - Zero suitable scenes returns `no_data` (valid outcome, not an error).
   - Fetches GeoTIFF bands (`B04`, `B05`, `B08`, `B11`, `dataMask`) via Python `POST /api/v1/storage/objects/fetch-and-upload` against `https://sh.dataspace.copernicus.eu/process/v1` into S3 and records `sentinel2_l2a_bands` in `farm_observations` (`deduplicationKey: sentinel-2:{boundaryId}:{sceneId}`).
2. **AgroMonitoring (`AgroMonitoringProvider`)**:
   - Validates area against configurable bounds (`AGROMONITORING_MIN_AREA_HA` = `1`, `AGROMONITORING_MAX_AREA_HA` = `3000`) without modifying the farmer's boundary.
   - Reuses or creates `ProviderPolygonMapping` (`POST /agro/1.0/polygons`) and fetches `GET /agro/1.0/soil`.
   - Stores normalized soil fields (`methodology: "provider_modeled"`) and raw response in `farm_observations`.
3. **Copernicus DEM (`CopernicusDemProvider`)**:
   - Reuses existing `VERIFIED` `copernicus_dem` `RasterArtifact` only when `farmId`, `boundaryId`, `boundaryVersion`, `demInstance`, `resolutionMeters`, and `processingVersion` all match.
   - Requests `COPERNICUS_30` (30m) from `https://sh.dataspace.copernicus.eu/process/v1` and falls back to `COPERNICUS_90` (90m) if `COPERNICUS_30` is unauthorized (`403`), persisting the actual dataset and resolution.

### Completion Criteria
- `COMPLETED`: Zero provider failures and at least one provider returned `completed` or `reused`.
- `PARTIAL_SUCCESS`: Mix of `completed`/`reused`/`no_data` and failures, OR all providers returned `no_data` (never reports `COMPLETED` when no usable data was collected).
- `RETRYING`: All providers failed with transient errors and retry budget remains.
- `FAILED`: Terminal failure across all providers.
