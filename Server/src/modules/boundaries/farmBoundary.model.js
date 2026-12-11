import mongoose from 'mongoose';

export const BOUNDARY_STATUSES = ['draft', 'confirmed', 'superseded'];
export const CAPTURE_METHODS = ['manual'];

const farmBoundarySchema = new mongoose.Schema(
  {
    farmId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Farm',
      required: true,
    },
    version: {
      type: Number,
      required: true,
      min: 1,
    },
    geometry: {
      type: {
        type: String,
        enum: ['Polygon'],
        required: true,
      },
      coordinates: {
        type: [[[Number]]],
        required: true,
      },
    },
    areaSqMeters: {
      type: Number,
      required: true,
      min: 0,
    },
    perimeterMeters: {
      type: Number,
      required: true,
      min: 0,
    },
    captureMethod: {
      type: String,
      enum: CAPTURE_METHODS,
      default: 'manual',
    },
    status: {
      type: String,
      enum: BOUNDARY_STATUSES,
      default: 'draft',
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    confirmedAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: 'farm_boundaries',
    timestamps: { createdAt: true, updatedAt: false },
  }
);

farmBoundarySchema.index({ farmId: 1, version: 1 }, { unique: true });
farmBoundarySchema.index({ geometry: '2dsphere' });
farmBoundarySchema.index({ farmId: 1, status: 1 });

export const FarmBoundary = mongoose.model('FarmBoundary', farmBoundarySchema);
