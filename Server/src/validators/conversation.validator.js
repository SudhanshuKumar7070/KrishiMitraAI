import { z } from 'zod';
import mongoose from 'mongoose';

export const objectIdSchema = z
  .string()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), {
    message: 'Invalid ObjectId format',
  });

export const farmIdParamSchema = {
  params: z.object({
    farmId: objectIdSchema,
  }),
};

export const conversationIdParamSchema = {
  params: z.object({
    conversationId: objectIdSchema,
  }),
};

export const createConversationSchema = {
  body: z.object({
    title: z.string().trim().min(1).max(200).optional(),
  }),
};

export const sendMessageSchema = {
  body: z.object({
    content: z
      .string()
      .trim()
      .min(1, 'Message content is required')
      .max(2000, 'Message is too long')
      .optional(),
    idempotencyKey: z.string().trim().optional(),
  }),
};