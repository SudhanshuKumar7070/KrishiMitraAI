import mongoose from 'mongoose';

const conversationSchema = new mongoose.Schema(
  {
    farmId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Farm',
      required: true,
      index: true,
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
      default: 'New Conversation',
    },
    status: {
      type: String,
      enum: ['active', 'closed'],
      default: 'active',
    },
  },
  {
    collection: 'conversations',
    timestamps: true,
  }
);

// Index for fast farm+owner lookups, and unique conversation per farm+owner
conversationSchema.index({ farmId: 1, ownerId: 1 }, { unique: false });

export const Conversation = mongoose.model('Conversation', conversationSchema);