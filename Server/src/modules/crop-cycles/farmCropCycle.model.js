import mongoose from 'mongoose';

export const CROP_CYCLE_STATUSES = ['planned', 'active', 'harvested', 'cancelled'];

const farmCropCycleSchema = new mongoose.Schema(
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
    cropName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    cropFamily: {
      type: String,
      trim: true,
      maxlength: 100,
      default: 'unspecified',
    },
    plantingDate: {
      type: Date,
      required: true,
    },
    expectedHarvestDate: {
      type: Date,
      default: null,
    },
    season: {
      type: String,
      trim: true,
      maxlength: 60,
      default: '',
    },
    status: {
      type: String,
      enum: CROP_CYCLE_STATUSES,
      default: 'planned',
    },
    dataType: {
      type: String,
      enum: ['farmer_reported'],
      default: 'farmer_reported',
    },
    recordedBy: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
  },
  {
    collection: 'farm_crop_cycles',
    timestamps: true,
  }
);

farmCropCycleSchema.index({ farmId: 1, boundaryId: 1, plantingDate: -1 });
// Prevent accidental duplicate active crop cycles for the same farm & boundary
farmCropCycleSchema.index(
  { farmId: 1, boundaryId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: 'active' } }
);

export const FarmCropCycle = mongoose.model('FarmCropCycle', farmCropCycleSchema);
