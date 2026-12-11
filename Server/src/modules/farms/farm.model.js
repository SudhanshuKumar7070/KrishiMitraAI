import mongoose from 'mongoose';

export const FARM_STATUSES = ['draft', 'active', 'inactive'];

const farmSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: '',
    },
    currentBoundaryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FarmBoundary',
      default: null,
    },
    currentIntelligenceSnapshotId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FarmIntelligenceSnapshot',
      default: null,
    },
    status: {
      type: String,
      enum: FARM_STATUSES,
      default: 'draft',
    },
  },
  {
    collection: 'farms',
    timestamps: true,
  }
);

farmSchema.index({ ownerId: 1, updatedAt: -1 });

export const Farm = mongoose.model('Farm', farmSchema);
