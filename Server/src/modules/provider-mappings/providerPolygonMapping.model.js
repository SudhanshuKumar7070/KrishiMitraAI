import mongoose from 'mongoose';

export const MAPPING_STATUSES = ['active', 'superseded', 'failed'];

const providerPolygonMappingSchema = new mongoose.Schema(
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
    provider: {
      type: String,
      required: true,
      trim: true,
    },
    providerAccountId: {
      type: String,
      required: true,
      trim: true,
      default: 'default',
    },
    externalPolygonId: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: MAPPING_STATUSES,
      default: 'active',
    },
  },
  {
    collection: 'provider_polygon_mappings',
    timestamps: true,
  }
);

providerPolygonMappingSchema.index(
  { provider: 1, providerAccountId: 1, externalPolygonId: 1 },
  { unique: true }
);
providerPolygonMappingSchema.index({ boundaryId: 1, provider: 1 });

export const ProviderPolygonMapping = mongoose.model(
  'ProviderPolygonMapping',
  providerPolygonMappingSchema
);
