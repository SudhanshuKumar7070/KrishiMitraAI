# Implementation Roadmap — Krishimitra AI

## Phase 0: Product Foundation & System Architecture *(Current Phase)*
- Inspect existing Model 1 repository.
- Document system, domain, database, pipeline, orchestrator, failure modes, security boundaries, and ADRs.
- List all unresolved technical decisions.

## Phase 1: Model 1 Hardening & Foundation *(Completed)*
- Next.js frontend + Leaflet/Geoman/Turf.js mapping.
- Node.js ES Module modular monolith + MongoDB transactional boundary lifecycle.
- Automated integration tests (`10/10` passing).

## Phase 1B: Async Infrastructure (Redis + BullMQ) *(Completed)*
- Dedicated Redis connection module, `information-gathering` BullMQ queue, versioned Zod job contract, placeholder processor, independent worker process (`server/src/worker.js`), `/api/health/ready` readiness probe, and bounded graceful shutdown.

## Phase 2–4: Geospatial Service, Raster Storage & Provider Integrations *(Completed)*
- Python FastAPI geospatial service (`geospatial-service/`), S3-compatible storage (`S3StorageAdapter` + `raster_artifacts` + reconciliation), and Sentinel-2 / AgroMonitoring / Copernicus DEM provider adapters.

## Phase 5: Shared Farm Intelligence & Soil Health Advisor *(Completed)*
- Python raster index (NDVI, SAVI, BSI, NDMI) & DEM terrain (elevation, slope, aspect) zonal statistics.
- Versioned immutable `farm_intelligence_snapshots` with strict `dataType` provenance.
- Cache-first Soil Health Advisor (`farm_baselines`) with deterministic metrics, Zod-validated interpretation, and unsupported-claim guardrails.

## Phase 6: Companion Planting Advisor & Crop Cycles *(Completed)*
- Implemented `farm_crop_cycles` CRUD with active-cycle uniqueness per farm boundary.
- Implemented curated versioned knowledge base (`kb-companion-v1.0`) and cache-first Companion Planting Advisor (`advisor_recommendations`).

## Phase 7: Crop Rotation Advisor *(Completed)*
- Implemented curated `kb-crop-rotation-v1.0` knowledge base and cache-first Crop Rotation Advisor (`cropRotation.service.js`) reusing `farm_crop_cycles`, `advisor_runs`, and `advisor_recommendations`.

## Phase 8: Soil Restoration Advisor & Dedicated OpenRouter LLM Architecture *(Completed)*
- Implemented Agent 4 (Soil Restoration Advisor) with curated `kb-soil-restoration-v1.0` knowledge base, `soilRestoration.service.js`, and `/api/farms/:farmId/soil-restoration/*` routes.
- Implemented shared OpenRouter LLM infrastructure (`server/src/modules/llm/`), per-advisor prompt/schema/guardrail/LLM modules for all 4 advisors, and internal-only `/internal/llm/*` endpoints protected by `x-internal-llm-key`.
- Production JWT/session authentication remains a subsequent milestone.

---

## Unresolved Technical Decisions (To Resolve Before Implementing Dependent Phases)

| Item | Reason Unresolved | Target Phase |
| :--- | :--- | :--- |
| Exact Sentinel-2 / Copernicus Data Space API tier, quotas, and cloud-cover threshold | Provider account/credentials not yet provisioned | Phase 3 |
| AgroMonitoring polygon sync rate limits and soil/weather payload schema | Provider API tier not yet provisioned | Phase 3 |
| Copernicus DEM tile resolution (30m vs 90m) and caching strategy | Storage/bandwidth trade-off pending S3 setup | Phase 2–3 |
| Exact deduplication key for `farm_observations` | Depends on finalized provider scene/acquisition IDs | Phase 3 |
| Crop taxonomy & `cropFamily` reference dataset for `farm_crop_cycles` | Agronomy dataset not yet selected | Phase 4 |
| LLM provider, model selection, and prompt/evaluation benchmarks for Advisors 1–4 | Advisor implementation deferred | Phase 4 |
| Authentication mechanism (JWT vs OAuth/OTP for farmers) | Explicitly deferred out of Phase 0 | Phase 5 |
