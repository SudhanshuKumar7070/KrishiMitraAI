# Technology Decisions — Krishimitra AI

## 1. Approved Stack Summary

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Frontend** | Next.js (App Router), React, TypeScript, Tailwind CSS | SSR/CSR flexibility, strong typing for API/domain contracts, rapid responsive UI. |
| **Mapping (Client)** | Leaflet, React-Leaflet, Leaflet-Geoman, Turf.js | Open-source GIS drawing/editing with configurable satellite tiles (no Google Maps tracing lock-in) and instant client-side previews. |
| **Main Backend** | Node.js (ES Modules), Express.js, Zod, Pino | Unified JS/TS ecosystem for APIs, orchestration, validation, and BullMQ workers in a modular monolith. |
| **Geospatial Compute** | Python, FastAPI, Rasterio, GeoPandas, Shapely, NumPy, GDAL | Industry-standard raster processing, polygon clipping, zonal stats, and DEM terrain derivatives. |
| **Database** | MongoDB + Mongoose | Native `2dsphere` `$geoIntersects`, flexible JSON observation payloads, multi-document ACID transactions. |
| **Background Queue** | Redis + BullMQ | Reliable async job retries, backoff, concurrency control, and job state tracking without Kafka overhead. |
| **Object Storage** | S3-compatible storage | Cost-effective storage for large GeoTIFF rasters and processing artifacts outside MongoDB. |

## 2. Explicit Non-Goals (Avoided Infrastructure)

- **No per-advisor microservices**: Keeps deployment, tracing, and shared intelligence access simple in a modular monolith.
- **No Kafka / RabbitMQ**: Redis + BullMQ is sufficient for background job volume in Phase 0–2.
- **No Kubernetes / LangGraph**: Avoids premature operational and framework complexity; advisor orchestration is deterministic code.
- **No hardcoded imagery or provider keys**: All tile URLs and provider credentials are environment-driven.
