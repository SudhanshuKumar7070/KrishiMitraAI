# Advisor Orchestration — Krishimitra AI

## 1. Central Advisor Orchestrator

All four advisors are invoked exclusively through a central **Advisor Orchestrator** inside the Node.js modular monolith. Direct, unrestricted agent-to-agent communication is prohibited.

```text
User selects feature
    │
Check latest recommendation (advisor_recommendations)
    │
Calculate dependency validity (dependencyHash)
    │
    +──── Valid result exists (and not forceRefresh)
    │          │
    │          Return stored result
    │
    +──── Missing, stale, or forceRefresh requested
               │
           Create / reuse active advisor_runs lock
               │
           Execute selected advisor module
               │
           Validate output against typed schema
               │
           Persist new AdvisorRecommendation (new version)
               │
           Return result
```

## 2. Cache-First Policy & Dependency Validity

A cached `AdvisorRecommendation` is valid if and only if its `dependencyHash` matches the current state of all relevant inputs:

- **Common Dependencies**:
  - `farm.currentBoundaryId` (boundary version)
  - Latest `farm_intelligence_snapshots.version`
  - Advisor `modelVersion` / prompt version
- **Advisor-Specific Dependencies**:
  - **Soil Health Advisor**: Shared Farm Intelligence snapshot.
  - **Companion Planting Advisor**: Shared Farm Intelligence snapshot + latest Soil Health recommendation version + current crop input.
  - **Crop Rotation Advisor**: Shared Farm Intelligence snapshot + latest Soil Health recommendation version + `farm_crop_cycles` history + target season.
  - **Soil Restoration Advisor**: Shared Farm Intelligence snapshot + latest Soil Health recommendation version + agricultural/crop history.

Additional rules:
- **Explicit Refresh**: Farmers can trigger `forceRefresh: true`, which bypasses cache hit and generates a new version while preserving older versions.
- **Concurrency Guard**: An active `advisor_runs` record (`PENDING` or `RUNNING`) for the same `(farmId, advisorType, dependencyHash)` prevents duplicate simultaneous LLM/compute executions.

## 3. Independent Advisor Contracts

### Agent 1 — Soil Health Advisor *(Implemented in Phase 5)*
- **Inputs**: `FarmIntelligenceSnapshot` (modelled soil metrics, derived vegetation indices, derived terrain, data quality, limitations).
- **Deterministic Layer**: [`computeDeterministicSoilHealthMetrics`](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/modules/advisors/soilHealth.service.js) computes reproducible indicators (`moistureIndicator`, `bareSoilExposure`, `vegetationCover`, `slopeErosionWatch`, `assessmentStatus`) in pure code — never by an LLM and never inventing a numerical soil-health score.
- **Interpretation Layer**: Grounded in snapshot evidence, Zod-validated (`soilHealthInterpretationSchema`), and guarded against unsupported soil chemistry/fertility claims (`UNSUPPORTED_ADVISOR_CLAIM`).
- **Persistence & Caching**: Stored in `farm_baselines` with `dependencyHash` (`boundaryVersion`, `snapshotVersion`, `processingVersion`, `modelVersion`), supporting `forceRefresh` and preserving historical assessments.

### Agent 2 — Companion Planting Advisor *(Implemented in Phase 6)*
- **Inputs**: `FarmIntelligenceSnapshot`, latest `FarmBaseline` (Soil Health Assessment), farmer-reported `FarmCropCycle` (or explicit `cropName`/`season`), and curated knowledge base [companionPlanting.kb.json](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/modules/advisors/knowledge/companionPlanting.kb.json) (`kb-companion-v1.0`).
- **Deterministic & Evidence Guardrails**: Evaluates compatibility (`compatible`, `conditionally_compatible`, `incompatible`) strictly against curated KB entries, attaches farm-derived moisture/slope considerations separately from KB evidence, returns `insufficient_evidence` for unknown crops, and rejects AI outputs referencing unknown crops or altered compatibility (`INVALID_ADVISOR_EVIDENCE_REFERENCE`).
- **Persistence & Caching**: Stored in `advisor_recommendations` (`advisorType: "companion_planting"`) with `dependencyHash` (`boundaryVersion`, `snapshotVersion`, `soilBaselineVersion`, `soilDependencyHash`, `cropContext`, `knowledgeBaseVersion`, `modelVersion`), preserving recommendation history.

### Agent 3 — Crop Rotation Advisor *(Implemented in Phase 7)*
- **Inputs**: Farmer-reported `FarmCropCycle` history (`active` + `harvested` cycles; `planned` cycles excluded), `FarmIntelligenceSnapshot`, latest `FarmBaseline` (Soil Health Assessment), optional target `season`, and curated knowledge base [cropRotation.kb.json](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/modules/advisors/knowledge/cropRotation.kb.json) (`kb-crop-rotation-v1.0`).
- **Sequence & Guardrails**: Evaluates family diversification (`isDifferentFamily`), detects repeated crop families, discloses missing seasonal or historical data honestly, returns `insufficient_evidence` for unknown crops, and rejects conflicting active crop cycles (`409 CONFLICTING_CROP_HISTORY`) or AI outputs referencing unknown crops (`502 INVALID_ADVISOR_EVIDENCE_REFERENCE`).
- **Persistence & Caching**: Reuses `advisor_runs` and `advisor_recommendations` (`advisorType: "crop_rotation"`) with `dependencyHash` covering `boundaryVersion`, `snapshotVersion`, `soilBaselineVersion`, `cropHistorySignature`, `targetSeason`, `knowledgeBaseVersion`, and `modelVersion`. Supports `forceRefresh`, `valid`/`stale`/`superseded` lifecycle, and `GET /latest` staleness checks (`409 RECOMMENDATION_STALE`).

### Agent 4 — Soil Restoration Advisor *(Implemented with OpenRouter LLM Architecture)*
- **Inputs**: `FarmIntelligenceSnapshot`, latest `FarmBaseline` (Soil Health Assessment), `FarmCropCycle` history, optional `focusArea`, and curated knowledge base [soilRestoration.kb.json](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/modules/advisors/knowledge/soilRestoration.kb.json) (`kb-soil-restoration-v1.0`).
- **Decision & Guardrails**: Evaluates restoration practices (`recommended`, `conditionally_recommended`) against observed indicators and KB practices; rejects unknown practice IDs, altered applicability statuses, unsupported NPK/pH/SOC/score claims, or missing KB source references.
- **Persistence & Caching**: Reuses `advisor_runs` and `advisor_recommendations` (`advisorType: "soil_restoration"`) with `dependencyHash` covering `boundaryVersion`, `snapshotVersion`, `soilBaselineVersion`, `cropHistorySignature`, `focusArea`, `knowledgeBaseVersion`, `promptVersion`, and `schemaVersion`.

## 4. OpenRouter LLM Integration

All four advisors share the OpenRouter client layer (`server/src/modules/llm/`) and expose dedicated internal-only invocation endpoints under `/internal/llm/*` (see [llm-architecture.md](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/docs/architecture/llm-architecture.md)). When `OPENROUTER_API_KEY` is configured, advisors invoke OpenRouter (`openrouter/free` by default, with per-advisor model overrides), record the `actualModel` returned by OpenRouter, and validate outputs against per-advisor Zod schemas and domain guardrails before persistence. Failed LLM runs mark `AdvisorRun` as `FAILED` and preserve prior `valid` recommendations.
