import mongoose from 'mongoose';

export const ALLOWED_DATA_TYPES = [
  'measured',
  'provider_observation',
  'derived',
  'modelled',
  'simulated',
];

export const SNAPSHOT_STATUSES = ['complete', 'partial', 'insufficient_data'];

const farmIntelligenceSnapshotSchema = new mongoose.Schema(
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
      min: 1,
    },
    snapshotVersion: {
      type: Number,
      required: true,
      min: 1,
    },
    inputHash: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: SNAPSHOT_STATUSES,
      required: true,
    },
    sourceObservationIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'FarmObservation',
      },
    ],
    sourceArtifactIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'RasterArtifact',
      },
    ],
    soilMetrics: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    vegetationMetrics: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    terrainMetrics: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    dataQuality: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    limitations: {
      type: [String],
      default: [],
    },
    processingVersion: {
      type: String,
      required: true,
      default: 'intel-v1.0',
    },
    generatedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  {
    collection: 'farm_intelligence_snapshots',
    timestamps: { createdAt: true, updatedAt: false },
  }
);

farmIntelligenceSnapshotSchema.index(
  { farmId: 1, boundaryId: 1, snapshotVersion: -1 },
  { unique: true }
);
farmIntelligenceSnapshotSchema.index(
  { farmId: 1, boundaryId: 1, inputHash: 1, processingVersion: 1 },
  { unique: true }
);
farmIntelligenceSnapshotSchema.index({ farmId: 1, generatedAt: -1 });

export const FarmIntelligenceSnapshot = mongoose.model(
  'FarmIntelligenceSnapshot',
  farmIntelligenceSnapshotSchema
);
