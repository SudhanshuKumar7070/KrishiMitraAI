import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema(
  {
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
      index: true,
    },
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
    role: {
      type: String,
      enum: ['user', 'assistant'],
      required: true,
    },
    content: {
      type: String,
      required: true,
      trim: true,
    },
    idempotencyKey: {
      type: String,
      sparse: true,
      index: true,
    },
    generationStatus: {
      type: String,
      enum: ['pending', 'completed', 'failed'],
      default: 'completed',
    },
    failureReason: {
      type: String,
      default: null,
    },
  },
  {
    collection: 'messages',
    timestamps: true,
  }
);

// Composite index for ordering messages within a conversation
messageSchema.index({ conversationId: 1, createdAt: 1 });

// Partial unique index on { conversationId, idempotencyKey } for user-message idempotency
// This allows null idempotencyKey (assistant messages) and unique constraint on user messages
messageSchema.index(
  { conversationId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { role: 'user', idempotencyKey: { $exists: true } } }
);

export const Message = mongoose.model('Message', messageSchema);