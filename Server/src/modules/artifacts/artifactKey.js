import crypto from 'crypto';
import ApiError from '../../utils/ApiError.js';

const SEGMENT_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

const CONTENT_TYPE_EXTENSIONS = {
  'image/tiff': 'tif',
  'image/geotiff': 'tif',
  'application/octet-stream': 'bin',
  'application/json': 'json',
};

function sanitizeSegment(value, fieldName) {
  const str = String(value || '').trim();
  if (!SEGMENT_REGEX.test(str)) {
    throw new ApiError(
      400,
      `Invalid ${fieldName} for object key generation`,
      'INVALID_OBJECT_KEY_SEGMENT'
    );
  }
  return str;
}

/**
 * Generates a collision-resistant, private S3 object key without using user-supplied filenames.
 * Pattern: farms/{farmId}/boundaries/{boundaryId}/runs/{runId}/{source}/{artifactType}/v{version}/{uuid}.{ext}
 */
export function buildArtifactObjectKey({
  farmId,
  boundaryId,
  runId = 'standalone',
  source,
  artifactType,
  artifactVersion = 1,
  contentType = 'image/tiff',
}) {
  const safeFarm = sanitizeSegment(farmId, 'farmId');
  const safeBoundary = sanitizeSegment(boundaryId, 'boundaryId');
  const safeRun = sanitizeSegment(runId, 'runId');
  const safeSource = sanitizeSegment(source, 'source');
  const safeType = sanitizeSegment(artifactType, 'artifactType');

  const versionNum = Number(artifactVersion);
  if (!Number.isInteger(versionNum) || versionNum < 1) {
    throw new ApiError(400, 'artifactVersion must be a positive integer', 'INVALID_ARTIFACT_VERSION');
  }

  const ext = CONTENT_TYPE_EXTENSIONS[contentType];
  if (!ext) {
    throw new ApiError(400, `Unsupported contentType: ${contentType}`, 'INVALID_CONTENT_TYPE');
  }

  const uniqueSuffix = crypto.randomUUID();
  return `farms/${safeFarm}/boundaries/${safeBoundary}/runs/${safeRun}/${safeSource}/${safeType}/v${versionNum}/${uniqueSuffix}.${ext}`;
}
