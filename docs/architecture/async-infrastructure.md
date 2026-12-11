# Async Infrastructure (Redis + BullMQ) — Krishimitra AI

## 1. Overview

Phase 1 establishes reusable asynchronous job queuing and worker execution using **Redis** and **BullMQ** while keeping the API (`server/src/server.js`) and Worker (`server/src/worker.js`) independently runnable.

## 2. Redis Connection Design

- **Module**: [redis.js](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/config/redis.js)
- **Configuration**: Environment-driven via [env.js](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/config/env.js) (`REDIS_URL` or `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_DB`, `REDIS_CONNECT_TIMEOUT_MS`, `REDIS_TLS`).
- **BullMQ Compatibility**:
  - Uses `maxRetriesPerRequest: null` so blocking worker commands (`BZPOPMIN`, `BLMOVE`) never fail prematurely with `MaxRetriesPerRequestError` during transient reconnects.
  - Uses a shared singleton connection (`getQueueRedisConnection()`) for queue producers and readiness pings, and dedicated connections (`createWorkerRedisConnection()`) for BullMQ workers.
  - Tracks all active connections for clean shutdown via `closeAllRedisConnections()`.
  - Never logs passwords or credentialed URLs.

## 3. Queue & Worker Architecture

- **Queue Registry**: [queueRegistry.js](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/queues/queueRegistry.js)
  - Initial queue: `information-gathering` ([queueNames.js](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/queues/queueNames.js)).
  - Default job options: `attempts: 4`, exponential backoff (`1000ms` base delay), bounded retention (`removeOnComplete` / `removeOnFail`).
- **Job Contract**: [informationGathering.contract.js](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/queues/contracts/informationGathering.contract.js)
  - Versioned Zod schema (`contractVersion: "1.0"`) requiring `farmId`, `boundaryId`, `triggeredBy`, and `requestId`.
- **Worker Registry & Placeholder Processor**:
  - [workerRegistry.js](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/workers/workerRegistry.js) registers workers explicitly (never on module import) and guards against duplicate startup.
  - [informationGathering.processor.js](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/workers/processors/informationGathering.processor.js) validates the payload and returns a structured placeholder result without calling external providers or running geospatial computations.

## 4. Retries, Idempotency & Failure Semantics

- **Permanent Validation Errors**: Invalid payloads throw `PermanentJobError` (extends BullMQ `UnrecoverableError`), so BullMQ immediately moves the job to `failed` without wasting retries.
- **Transient Errors**: `TransientJobError` and standard runtime errors trigger BullMQ's exponential backoff retry policy (up to 4 attempts).
- **Important Distinction**:
  - **At-least-once job execution**: BullMQ guarantees at-least-once delivery; a worker crash or stalled job lock can re-run a job.
  - **Duplicate job submission**: Enqueueing uses a deterministic `jobId` (`ig_<farmId>_<boundaryId>_<requestId>`) so identical submissions while a job is active/waiting do not create duplicate queue entries.
  - **Idempotent business processing**: Queue-level `jobId` deduplication does **not** by itself guarantee exactly-once database/provider side effects. Future Phase 3 processors must use idempotent database writes (e.g., unique observation/run keys) because a retried job may have partially succeeded before failing.

## 5. Health & Graceful Shutdown

- **Liveness**: `GET /api/health` returns `200` when Express is responsive.
- **Readiness**: `GET /api/health/ready` checks MongoDB (`readyState === 1`) and Redis (`PING`), returning `503` if either is unavailable, without exposing credentials or hostnames.
- **Shutdown**: Both [server.js](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/server.js) and [worker.js](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/worker.js) handle `SIGINT`/`SIGTERM` with a bounded `SHUTDOWN_TIMEOUT_MS` (default `10000ms`), closing workers/HTTP -> queues -> Redis -> MongoDB cleanly.

## 6. Local Development Commands

```bash
# Start Redis locally (Docker example)
docker run -d --name krishimitra-redis -p 6379:6379 redis:7-alpine

# Start API process
npm --prefix server run dev

# Start Worker process (in a separate terminal)
npm --prefix server run dev:worker

# Run automated tests
npm --prefix server test

# Run with real local Redis integration test enabled
REDIS_INTEGRATION_TEST=true npm --prefix server test
```

## 7. Known Limitations

- Local Redis is not bundled in the repository; developers must run Redis locally (e.g., Docker) to test live queue processing and `/api/health/ready` returning `200`.
- The Information Gathering processor is a placeholder in Phase 1; external provider adapters and `information_gathering_runs` persistence are scheduled for Phase 3.
