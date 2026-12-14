import asyncHandler from '../../utils/asyncHandler.js';
import { verifyFarmOwnership } from '../farms/farm.service.js';
import { Conversation } from './conversation.model.js';
import { Message } from '../messages/message.model.js';

export const createConversation = asyncHandler(async (req, res) => {
  const { farmId } = req.params;
  const ownerId = req.user.id;

  // Verify farm ownership
  await verifyFarmOwnership(farmId, ownerId);

  // Derive title from first user message, or use default
  const conversation = await Conversation.create({
    farmId,
    ownerId,
    title: 'New Conversation',
    status: 'active',
  });

  res.status(201).json({
    success: true,
    data: conversation,
  });
});

export const listConversations = asyncHandler(async (req, res) => {
  const { farmId } = req.params;
  const ownerId = req.user.id;

  // Verify farm ownership
  await verifyFarmOwnership(farmId, ownerId);

  const conversations = await Conversation.find({ farmId, ownerId })
    .sort({ updatedAt: -1 })
    .lean();

  res.status(200).json({
    success: true,
    data: conversations,
  });
});

export const getConversationMessages = asyncHandler(async (req, res) => {
  const { farmId, conversationId } = req.params;
  const ownerId = req.user.id;

  // Verify farm ownership
  await verifyFarmOwnership(farmId, ownerId);

  // Verify conversation belongs to the requested farm and owner
  const conversation = await Conversation.findOne({
    _id: conversationId,
    farmId,
    ownerId,
  }).lean();

  if (!conversation) {
    return res.status(404).json({
      success: false,
      error: 'Conversation not found or access denied',
    });
  }

  const messages = await Message.find({ conversationId })
    .sort({ createdAt: 1 })
    .lean();

  res.status(200).json({
    success: true,
    data: messages,
  });
});