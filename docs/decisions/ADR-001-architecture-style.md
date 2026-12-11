# ADR-001: Modular Monolith Backend + Dedicated Python Geospatial Service

## Status
Accepted

## Context
Krishimitra AI requires web API orchestration (farms, boundaries, crop cycles, advisor caching) alongside heavy raster/geospatial computation (Sentinel-2 bands, Copernicus DEM slope/aspect, zonal statistics).

## Decision
Use a **Modular Monolith** in Node.js (Express, ES Modules) for the main application backend, paired with a single **dedicated Python FastAPI Geospatial Service** for raster/GIS processing. Do not create separate microservices for each of the four advisors.

## Alternatives Considered
1. **Microservices per Advisor & Provider**: High operational overhead (service discovery, distributed tracing, network serialization) for a small engineering team.
2. **Pure Node.js Monolith**: Lacks mature raster/GDAL/Rasterio/NumPy tooling for satellite imagery and DEM terrain analysis.

## Trade-offs
- **Pros**: Simple deployment, shared in-process contracts for advisors, clear boundary between IO/orchestration (Node.js) and scientific raster compute (Python).
- **Cons**: Node.js and Python services must be deployed and versioned together; advisor scaling is coupled to the monolith until horizontal scaling is needed.

## Consequences
- All application modules (`farms`, `boundaries`, `baselines`, `intelligence`, `advisors`) live as isolated modules inside `server/src/modules/`.
- Python geospatial service communicates over a well-defined internal HTTP contract and S3 object keys.
