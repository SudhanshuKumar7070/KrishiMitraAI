import mongoose from 'mongoose';

export const BASELINE_STATUSES = [
  'queued',
  'processing',
  'partial',
  'completed',
  'failed',
  'unavailable',
];

export const ASSESSMENT_STATUSES = [
  'insufficient_data',
  'limited_evidence',
  'indicators_requiring_attention',
  'adequate_baseline_indicators',
];

const farmBaselineSchema = new mongoose.Schema(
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
      default: null,
    },
    intelligenceSnapshotId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FarmIntelligenceSnapshot',
      default: null,
    },
    intelligenceSnapshotVersion: {
      type: Number,
      default: null,
    },
    dependencyHash: {
      type: String,
      trim: true,
      default: null,
    },
    version: {
      type: Number,
      required: true,
      min: 1,
    },
    status: {
      type: String,
      enum: BASELINE_STATUSES,
      default: 'queued',
    },
    assessmentStatus: {
      type: String,
      enum: ASSESSMENT_STATUSES,
      default: null,
    },
    providers: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    observationIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'FarmObservation',
      },
    ],
    evidenceReferences: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    metrics: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    summary: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    findings: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    limitations: {
      type: [String],
      default: [],
    },
    farmerPresentation: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    processingVersion: {
      type: String,
      default: 'model-1-v0.1',
    },
    modelVersion: {
      type: String,
      default: 'baseline-1.0',
    },
    generatedAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: 'farm_baselines',
    timestamps: { createdAt: true, updatedAt: false },
  }
);

farmBaselineSchema.index({ farmId: 1, generatedAt: -1 });
farmBaselineSchema.index({ farmId: 1, boundaryId: 1, version: -1 });
farmBaselineSchema.index({ farmId: 1, dependencyHash: 1 });

export const FarmBaseline = mongoose.model('FarmBaseline', farmBaselineSchema);
