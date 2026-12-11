import mongoose from 'mongoose';

export const GATHERING_RUN_STATUSES = [
  'PENDING',
  'RUNNING',
  'PARTIAL_SUCCESS',
  'COMPLETED',
  'FAILED',
  'RETRYING',
];

const providerOutcomeSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: ['pending', 'completed', 'no_data', 'reused', 'failed'],
      default: 'pending',
    },
    message: { type: String, default: '' },
    errorCode: { type: String, default: null },
    retryable: { type: Boolean, default: false },
    observationIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'FarmObservation' }],
    artifactIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'RasterArtifact' }],
  },
  { _id: false }
);

const informationGatheringRunSchema = new mongoose.Schema(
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
    boundaryVersion: {
      type: Number,
      required: true,
    },
    requestId: {
      type: String,
      required: true,
      trim: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
    },
    payloadHash: {
      type: String,
      default: null,
    },
    triggeredBy: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: GATHERING_RUN_STATUSES,
      default: 'PENDING',
    },
    providerOutcomes: {
      sentinel2: { type: providerOutcomeSchema, default: () => ({}) },
      agroMonitoring: { type: providerOutcomeSchema, default: () => ({}) },
      copernicusDem: { type: providerOutcomeSchema, default: () => ({}) },
    },
    processingVersion: {
      type: String,
      default: 'phase-4-v1',
    },
    attempts: {
      type: Number,
      default: 0,
    },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  {
    collection: 'information_gathering_runs',
    timestamps: true,
  }
);

informationGatheringRunSchema.index({ idempotencyKey: 1 }, { unique: true });
informationGatheringRunSchema.index({ farmId: 1, createdAt: -1 });

export const InformationGatheringRun = mongoose.model(
  'InformationGatheringRun',
  informationGatheringRunSchema
);
