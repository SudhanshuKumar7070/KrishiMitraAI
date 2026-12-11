# ADR-004: Background Job Processing with Redis and BullMQ

## Status
Accepted

## Context
Collecting data from Sentinel-2, AgroMonitoring, and Copernicus DEM, followed by Python raster processing, involves high-latency network and compute operations that cannot block HTTP request/response cycles.

## Decision
Use **Redis + BullMQ** for asynchronous job queuing, retries, exponential backoff, and job state tracking (`PENDING`, `RUNNING`, `PARTIAL_SUCCESS`, `COMPLETED`, `FAILED`, `RETRYING`).

## Alternatives Considered
1. **Apache Kafka**: Unnecessary operational complexity for current job throughput and request-response orchestration.
2. **In-Process `setTimeout` / Promises**: Jobs are lost on server restart and lack retry/backoff durability.

## Trade-offs
- **Pros**: Lightweight, native Node.js integration, built-in retries/concurrency/rate-limiting, durable across restarts.
- **Cons**: Introduces Redis as a required infrastructure dependency in Phase 2+.

## Consequences
- Information gathering and advisor runs use idempotency keys to prevent duplicate queued jobs.
- Partial provider failures are isolated per adapter so healthy data is still persisted.
