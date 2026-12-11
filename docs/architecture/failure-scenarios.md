# Failure Scenarios & Resilience — Krishimitra AI

## 1. Boundary Confirmation Failures
- **Scenario**: Database error or concurrent confirmation request during `POST /api/farms/:farmId/boundaries/:boundaryId/confirm`.
- **Handling**: Executed inside a MongoDB multi-document transaction with optimistic concurrency filter `{ _id, farmId, status: "draft" }`. Any error aborts the transaction: the prior confirmed boundary remains `confirmed`, the draft remains `draft`, and `farms.currentBoundaryId` is unchanged. Concurrent requests receive `409 Conflict`.

## 2. Partial Provider Failures (Information Gathering)
- **Scenario**: Sentinel-2 is cloudy or rate-limited while AgroMonitoring and Copernicus DEM succeed.
- **Handling**: Each adapter runs independently. Failed/unavailable providers record error details in `information_gathering_runs.providerStatuses`; successful providers persist their `farm_observations` and contribute to a `PARTIAL_SUCCESS` `FarmIntelligenceSnapshot` with explicit `limitations`.

## 3. All Providers Unavailable
- **Scenario**: No provider credentials configured or all external APIs are down.
- **Handling**: Job transitions to `FAILED` (or `unavailable` in Model 1 stub). UI displays honest status and limitations; **never** fabricates environmental readings.

## 4. Python Geospatial Service Unavailable
- **Scenario**: FastAPI service times out or crashes while processing a raster.
- **Handling**: BullMQ retries the geospatial step with exponential backoff. Raw rasters already saved in S3 do not need to be re-downloaded from external providers.

## 5. Poor GPS Accuracy or Overlapping Farm Resolution
- **Scenario**: Farmer's device reports `accuracyMeters > 100` or GPS falls inside multiple overlapping farms.
- **Handling**: Backend returns `poorGpsAccuracy: true` and/or `MULTIPLE_MATCHES`, requiring explicit farmer selection or manual map panning rather than auto-selecting or merging farms.

## 6. Duplicate Advisor Execution / LLM Failure
- **Scenario**: Farmer double-clicks an advisor button, or LLM output fails schema validation.
- **Handling**: Active `advisor_runs` partial unique index prevents concurrent duplicate runs. Invalid LLM outputs fail validation, mark the `advisor_runs` record `FAILED`, and preserve any prior valid cached `AdvisorRecommendation`.
