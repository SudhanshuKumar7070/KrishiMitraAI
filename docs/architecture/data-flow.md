# Data Flow — Krishimitra AI

## 1. Farm Mapping & Boundary Lifecycle Flow

```mermaid
sequenceDiagram
    actor Farmer
    participant UI as Next.js + Leaflet
    participant API as Node.js Backend
    participant DB as MongoDB

    Farmer->>UI: Request GPS & Draw Polygon
    UI->>UI: Turf.js Preview (Area, Perimeter, Kinks)
    UI->>API: POST /api/farms/resolve-location (lat, lng, accuracy)
    API->>DB: $geoIntersects on confirmed farm_boundaries
    DB-->>API: 0, 1, or N candidate farms
    API-->>UI: Candidate farm(s) or CREATE_NEW_FARM

    Farmer->>UI: Save Draft Boundary
    UI->>API: POST /api/farms/:farmId/boundaries (GeoJSON Polygon)
    API->>API: Independent Turf.js validation & measurement
    API->>DB: Insert FarmBoundary (status: draft, version: N+1)
    DB-->>API: Draft Boundary

    Farmer->>UI: Confirm Boundary
    UI->>API: POST /api/farms/:farmId/boundaries/:boundaryId/confirm
    API->>DB: Start MongoDB Transaction
    API->>DB: Mark prior confirmed boundary -> superseded
    API->>DB: Mark draft boundary -> confirmed
    API->>DB: Update farms.currentBoundaryId
    API->>DB: Commit Transaction
    API-->>UI: Confirmed Boundary v(N+1)
```

## 2. Information Gathering & Geospatial Processing Flow

```mermaid
flowchart TD
    Confirmed["Confirmed Boundary v(N)"] --> Job["Create InformationGatheringRun (PENDING)"]
    Job --> Queue["Enqueue in BullMQ / Redis"]
    Queue --> Parallel["Execute Provider Adapters in Parallel"]

    Parallel --> S2["Sentinel-2 Adapter"]
    Parallel --> Agro["AgroMonitoring Adapter"]
    Parallel --> DEM["Copernicus DEM Adapter"]

    S2 -->|Raw Bands| S3[("S3 Object Storage")]
    DEM -->|DEM Tiles| S3
    Agro -->|Time-series JSON| Norm["Normalize & Validate"]

    S3 --> PyGeo["Python Geospatial Service (FastAPI)"]
    PyGeo -->|Clip, Zonal Stats, NDVI/SAVI/BSI/NDMI, Slope/Aspect| Norm

    Norm --> Obs["Append to farm_observations (linked to boundaryId)"]
    Obs --> Snapshot["Generate FarmIntelligenceSnapshot"]
    Snapshot --> Readiness["Evaluate Advisor Data Readiness"]
```

## 3. Cache-First Advisor Orchestration Flow

```mermaid
flowchart TD
    Select["Farmer Selects Advisor (1..4)"] --> Check["Query Latest AdvisorRecommendation"]
    Check --> Valid{"Valid for currentBoundaryId, snapshotVersion, inputs, modelVersion?"}

    Valid -->|Yes & Not Force Refresh| ReturnCached["Return Stored Recommendation"]
    Valid -->|No or Force Refresh| Lock["Acquire/Check Active AdvisorRun (Idempotency)"]

    Lock --> Execute["Run Selected Advisor Module"]
    Execute --> ValidateOut["Validate Output Contract & Separate Deterministic Metrics"]
    ValidateOut --> Persist["Persist AdvisorRecommendation (New Version)"]
    Persist --> ReturnNew["Return New Recommendation"]
```
