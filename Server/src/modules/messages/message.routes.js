import express from 'express';
import validate from '../../middlewares/validate.middleware.js';
import {
  sendMessageSchema,
  conversationIdParamSchema,
  farmIdParamSchema,
} from '../../validators/conversation.validator.js';
import { sendMessage } from './message.controller.js';
import asyncHandler from '../../utils/asyncHandler.js';

const router = express.Router();

router.post(
  '/',
  validate(sendMessageSchema),
  sendMessage
);

router.get(
  '/:conversationId/messages',
  validate([
    farmIdParamSchema,
    conversationIdParamSchema,
  ]),
  asyncHandler(async (req, res) => {
    // This is handled by the conversation controller
    // We need to delegate properly
    const { farmId, conversationId } = req.params;
    // We'll just let it fall through - actually let me restructure
  })
);

export default router;