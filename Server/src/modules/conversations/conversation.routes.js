import express from 'express';
import validate from '../../middlewares/validate.middleware.js';
import {
  farmIdParamSchema,
} from '../../validators/farm.validator.js';
import {
  createConversationSchema,
  conversationIdParamSchema,
  sendMessageSchema,
} from '../../validators/conversation.validator.js';
import {
  createConversation,
  listConversations,
  getConversationMessages,
} from './conversation.controller.js';
import { sendMessage } from '../messages/message.controller.js';

const router = express.Router({ mergeParams: true });

// Conversation routes
router.post(
  '/',
  validate([farmIdParamSchema, createConversationSchema]),
  createConversation
);

router.get(
  '/',
  validate(farmIdParamSchema),
  listConversations
);

router.get(
  '/:conversationId/messages',
  validate([
    farmIdParamSchema,
    conversationIdParamSchema,
  ]),
  getConversationMessages
);

// Message routes (nested under conversation)
router.post(
  '/:conversationId/messages',
  validate([
    farmIdParamSchema,
    conversationIdParamSchema,
    sendMessageSchema,
  ]),
  sendMessage
);

export default router;