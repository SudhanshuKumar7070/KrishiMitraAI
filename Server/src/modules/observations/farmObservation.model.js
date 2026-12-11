import mongoose from 'mongoose';

const farmObservationSchema = new mongoose.Schema(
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
    deduplicationKey: {
      type: String,
      trim: true,
    },
    source: {
      type: String,
      required: true,
      trim: true,
    },
    observationType: {
      type: String,
      required: true,
      trim: true,
    },
    observedAt: {
      type: Date,
      required: true,
    },
    ingestedAt: {
      type: Date,
      default: Date.now,
    },
    data: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    artifactIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'RasterArtifact',
      },
    ],
  },
  {
    collection: 'farm_observations',
    timestamps: { createdAt: true, updatedAt: false },
  }
);

farmObservationSchema.index({ farmId: 1, observedAt: -1 });
farmObservationSchema.index({ farmId: 1, boundaryId: 1, source: 1, observedAt: -1 });
farmObservationSchema.index({ deduplicationKey: 1 }, { unique: true, sparse: true });

export const FarmObservation = mongoose.model('FarmObservation', farmObservationSchema);
