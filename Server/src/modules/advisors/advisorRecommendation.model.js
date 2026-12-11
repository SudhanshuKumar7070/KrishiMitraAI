import mongoose from 'mongoose';

export const ADVISOR_TYPES = ['companion_planting', 'crop_rotation', 'soil_restoration'];
export const RECOMMENDATION_STATUSES = ['completed', 'insufficient_evidence'];
export const VALIDITY_STATUSES = ['valid', 'stale', 'superseded'];

const advisorRecommendationSchema = new mongoose.Schema(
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
    cropCycleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FarmCropCycle',
      default: null,
    },
    intelligenceSnapshotId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FarmIntelligenceSnapshot',
      required: true,
    },
    intelligenceSnapshotVersion: {
      type: Number,
      required: true,
    },
    soilBaselineId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FarmBaseline',
      required: true,
    },
    soilBaselineVersion: {
      type: Number,
      required: true,
    },
    advisorType: {
      type: String,
      enum: ADVISOR_TYPES,
      required: true,
    },
    version: {
      type: Number,
      required: true,
      min: 1,
    },
    inputContext: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    knowledgeBaseVersion: {
      type: String,
      required: true,
    },
    modelVersion: {
      type: String,
      default: null,
    },
    dependencyHash: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: RECOMMENDATION_STATUSES,
      required: true,
    },
    validityStatus: {
      type: String,
      enum: VALIDITY_STATUSES,
      default: 'valid',
    },
    result: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    generatedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  {
    collection: 'advisor_recommendations',
    timestamps: { createdAt: true, updatedAt: false },
  }
);

advisorRecommendationSchema.index({ farmId: 1, advisorType: 1, version: -1 });
advisorRecommendationSchema.index({ farmId: 1, advisorType: 1, dependencyHash: 1 });

export const AdvisorRecommendation = mongoose.model(
  'AdvisorRecommendation',
  advisorRecommendationSchema
);
