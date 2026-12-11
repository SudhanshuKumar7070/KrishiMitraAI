import mongoose from 'mongoose';

export const ADVISOR_RUN_STATUSES = ['PENDING', 'RUNNING', 'COMPLETED', 'FAILED'];

const advisorRunSchema = new mongoose.Schema(
  {
    farmId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Farm',
      required: true,
    },
    advisorType: {
      type: String,
      enum: ['soil_health', 'companion_planting', 'crop_rotation', 'soil_restoration'],
      required: true,
    },
    snapshotId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FarmIntelligenceSnapshot',
      default: null,
    },
    dependencyHash: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ADVISOR_RUN_STATUSES,
      default: 'PENDING',
    },
    error: {
      type: String,
      default: null,
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: 'advisor_runs',
    timestamps: true,
  }
);

advisorRunSchema.index({ farmId: 1, advisorType: 1, createdAt: -1 });
advisorRunSchema.index(
  { farmId: 1, advisorType: 1, dependencyHash: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['PENDING', 'RUNNING'] } },
  }
);

export const AdvisorRun = mongoose.model('AdvisorRun', advisorRunSchema);
