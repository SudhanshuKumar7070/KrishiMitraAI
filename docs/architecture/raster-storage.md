# Raster Object Storage Architecture — Krishimitra AI

## 1. Storage Architecture Decision

Krishimitra AI uses an **S3-compatible object storage abstraction** (`MinIO` for local development; `AWS S3`, `Cloudflare R2`, or `GCS S3-interop` in production).

- **Primary Binary Storage Owner (`geospatial-service/` — Python)**: Python implements [S3StorageAdapter](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/geospatial-service/app/storage/s3_adapter.py) behind the [StorageAdapter](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/geospatial-service/app/storage/base.py) interface. Python streams GeoTIFF rasters and processing artifacts directly to/from S3 without proxying large binaries through Node.js.
- **Metadata & Lifecycle Owner (`server/` — Node.js + MongoDB)**: Node.js manages `raster_artifacts` metadata, object key generation, and upload verification state without duplicating S3 binary streaming logic.

## 2. Object Key Convention

Keys are generated server-side in [artifactKey.js](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/modules/artifacts/artifactKey.js) — never from user-supplied filenames:

```text
farms/{farmId}/boundaries/{boundaryId}/runs/{runId}/{source}/{artifactType}/v{artifactVersion}/{uuid}.{ext}
```

- **Collision-resistant**: Combines farm/boundary/run hierarchy with a UUIDv4 suffix.
- **Not an authorization token**: Predictable key structure is never used as proof of access permission; all buckets remain private.

## 3. Artifact Metadata (`raster_artifacts` Collection)

Defined in [rasterArtifact.model.js](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/modules/artifacts/rasterArtifact.model.js):
- **Fields**: `farmId`, `boundaryId`, `runId`, `source`, `artifactType`, `artifactVersion`, `objectKey`, `contentType`, `sizeBytes`, `checksumSha256`, `processingVersion`, `status`, `failureReason`, `verifiedAt`, `createdAt`, `updatedAt`.
- **Indexes**:
  - `{ objectKey: 1 }` (**unique**)
  - `{ farmId: 1, boundaryId: 1, status: 1 }`
  - `{ status: 1, createdAt: 1 }` (for stale `PENDING_UPLOAD` reconciliation)

## 4. Cross-Service Upload Contract & State Transitions

MongoDB and S3 do **not** share an atomic transaction. Artifacts follow an explicit state machine:

```text
PENDING_UPLOAD ──> UPLOADED ──> VERIFIED
       │              │
       └──────────────┴──> FAILED
```

### 7-Step Cross-Service Upload Contract (`executeCrossServiceUpload`)
1. Node.js creates `PENDING_UPLOAD` metadata in `raster_artifacts` with a server-generated `objectKey`.
2. Node.js passes the approved `objectKey` to Python.
3. Python streams the binary to S3 via `S3StorageAdapter.upload_stream()`, computing SHA-256 and `size_bytes` incrementally.
4. Python returns `{ objectKey, checksumSha256, sizeBytes, contentType }`.
5. Node.js validates the returned `objectKey` and `contentType` against the `PENDING_UPLOAD` record.
6. Node.js atomically transitions `PENDING_UPLOAD -> UPLOADED`.
7. Node.js verifies `sizeBytes` and `checksumSha256` against expected values and atomically transitions `UPLOADED -> VERIFIED` (never regressing an already `VERIFIED` record).

## 5. Artifact Reconciliation Workflow (`reconcileStalePendingUploads`)

Configured via `ARTIFACT_STALE_THRESHOLD_MINUTES` (default `60`) and `ARTIFACT_RECONCILIATION_BATCH_SIZE` (default `25`) in [artifact.service.js](file:///c:/Users/91707/OneDrive/Desktop/Krishimitra%20AI/server/src/modules/artifacts/artifact.service.js):
1. Queries a bounded batch of `PENDING_UPLOAD` records older than `staleThresholdMinutes` with no active lease lock.
2. Acquires a short-lived atomic lease lock (`reconciliationLockUntil`, `reconciliationLockOwner`) so concurrent reconciliation workers cannot process the same artifact simultaneously.
3. Queries Python (`GET /api/v1/storage/objects/metadata`) to inspect S3 state:
   - **Object present & valid size**: atomically transitions `PENDING_UPLOAD -> VERIFIED` (guarded by `status: 'PENDING_UPLOAD'` so overlapping uploads are never overwritten).
   - **Object confirmed missing (`404 STORAGE_OBJECT_NOT_FOUND`)**: marks `FAILED`.
   - **Storage temporarily unavailable (`503`/`504`)**: releases the lock and **preserves** `PENDING_UPLOAD` for the next sweep.
4. Never permanently deletes objects from S3 during reconciliation.

## 5. Security Controls

- Buckets are **private** (`mc anonymous set none`); no public read access.
- Credentials (`S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`) are read strictly from environment variables and never logged.
- Object keys are validated against path traversal (`..`, leading `/`) and strict character allowlists; content types are restricted to an explicit allowlist.
- Presigned download URLs are bounded (`<= S3_MAX_PRESIGNED_EXPIRY_SECONDS`, default `900s`).
- **Credential Rotation**: Rotate IAM/MinIO access keys by creating a secondary key pair, updating `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` in secrets manager, rolling service processes, and revoking the old key.

## 6. Local Development (MinIO)

```powershell
# Start MinIO + Redis and initialize private bucket 'krishimitra-rasters'
docker compose up -d

# MinIO API: http://127.0.0.1:9000
# MinIO Console: http://127.0.0.1:9001
```

## 7. Production Provider Configuration

To switch from MinIO to AWS S3 or Cloudflare R2, update environment variables without code changes:
- **AWS S3**: Leave `S3_ENDPOINT_URL` empty, set `S3_REGION`, `S3_BUCKET`, `S3_FORCE_PATH_STYLE=false`, and attach an IAM role or least-privilege credentials.
- **Cloudflare R2**: Set `S3_ENDPOINT_URL=https://<account_id>.r2.cloudflarestorage.com`, `S3_REGION=auto`, `S3_FORCE_PATH_STYLE=true`.
