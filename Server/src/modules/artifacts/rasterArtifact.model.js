import mongoose from 'mongoose';

export const ARTIFACT_STATUSES = [
  'PENDING_UPLOAD',
  'UPLOADED',
  'VERIFIED',
  'FAILED',
  'ARCHIVED',
];

export const ALLOWED_ARTIFACT_CONTENT_TYPES = [
  'image/tiff',
  'image/geotiff',
  'application/octet-stream',
  'application/json',
];

const rasterArtifactSchema = new mongoose.Schema(
  {
    farmId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Farm',
      required: true,
    },
    boundaryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FarmBoundary',
      required: true,
    },
    runId: {
      type: String,
      trim: true,
      default: 'standalone',
    },
    source: {
      type: String,
      required: true,
      trim: true,
    },
    artifactType: {
      type: String,
      required: true,
      trim: true,
    },
    artifactVersion: {
      type: Number,
      required: true,
      min: 1,
      default: 1,
    },
    objectKey: {
      type: String,
      required: true,
      trim: true,
    },
    contentType: {
      type: String,
      required: true,
      enum: ALLOWED_ARTIFACT_CONTENT_TYPES,
    },
    sizeBytes: {
      type: Number,
      min: 0,
      default: 0,
    },
    expectedSizeBytes: {
      type: Number,
      min: 0,
      default: null,
    },
    checksumSha256: {
      type: String,
      trim: true,
      default: null,
    },
    expectedChecksumSha256: {
      type: String,
      trim: true,
      default: null,
    },
    processingVersion: {
      type: String,
      trim: true,
      default: 'v1',
    },
    status: {
      type: String,
      enum: ARTIFACT_STATUSES,
      default: 'PENDING_UPLOAD',
    },
    failureReason: {
      type: String,
      default: null,
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
    reconciliationLockUntil: {
      type: Date,
      default: null,
    },
    reconciliationLockOwner: {
      type: String,
      default: null,
    },
    lastReconciledAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: 'raster_artifacts',
    timestamps: true,
  }
);

rasterArtifactSchema.index({ objectKey: 1 }, { unique: true });
rasterArtifactSchema.index({ farmId: 1, boundaryId: 1, status: 1 });
rasterArtifactSchema.index({ status: 1, createdAt: 1 });

export const RasterArtifact = mongoose.model('RasterArtifact', rasterArtifactSchema);
