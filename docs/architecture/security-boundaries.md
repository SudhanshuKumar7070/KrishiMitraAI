# Krishimitra AI — Security Boundaries

## 1. Secret & Credential Isolation
- `OPENROUTER_API_KEY` is strictly server-side in `server/src/config/env.js`. It is never sent to Next.js client bundles or returned in any API response.
- `llmLogger.js` logs only operational telemetry (`advisorType`, `configuredModel`, `actualModel`, `promptVersion`, `schemaVersion`, `requestDurationMs`, `usage`, `status`) and never logs `Authorization` headers, API keys, or full prompts.
- External data provider credentials (CDSE OAuth, AgroMonitoring API key, S3/MinIO access keys) remain strictly isolated to backend services.

## 2. Internal-Only Service Boundaries
- **Internal LLM Endpoints (`/internal/llm/*`)**: Protected by `requireInternalLlmAccess` (`server/src/middlewares/internalOnly.middleware.js`) using constant-time comparison (`crypto.timingSafeEqual`) against `INTERNAL_LLM_SECRET` via the `x-internal-llm-key` header. Fails closed (`503`) if `INTERNAL_LLM_SECRET` is not configured.
- **Python Geospatial Service**: Internal HTTP service called only by the Node.js backend (`geospatialClient.js`), never directly by browsers.
- **Raster Object Storage (S3/MinIO)**: Private buckets only; object keys are server-generated and never derived from user filenames.

## 3. Public API Boundaries (`/api/*`)
- Farm, boundary, crop-cycle, intelligence, and advisor recommendation routes require authenticated user context (`authenticate`) and strict farm ownership verification (`verifyFarmOwnership`).
- Cross-farm and cross-boundary access is rejected at the service and database query layers.
