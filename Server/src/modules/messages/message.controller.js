import asyncHandler from '../../utils/asyncHandler.js';
import { verifyFarmOwnership } from '../farms/farm.service.js';
import { Farm } from '../farms/farm.model.js';
import { Conversation } from '../conversations/conversation.model.js';
import { Message } from './message.model.js';
import { invokeAdvisorLlm } from '../llm/llmClient.js';
import { buildFarmContext as buildFarmContextBuilder } from '../farm-advisor/farmContextBuilder.service.js';
import { z } from 'zod';
import { LlmError } from '../llm/llmErrors.js';

/**
 * Build the Farm Advisor system prompt and context payload.
 * Keeps the initial context builder simple as specified.
 */
function buildFarmAdvisorSystemPrompt() {
  return `You are the Krishimitra Farm Advisor, a knowledgeable permaculture and crop advisor assistant.

Your role is to help farmers make informed decisions about their farms based on the provided farm context.

Guidelines:
- Always respond directly to context.currentQuestion (for example, if the farmer says "hi" or asks a specific question, reply to that message directly and naturally while referencing relevant farm context).
- Answer questions using the supplied farm context and context.conversation.recentMessages history.
- Be transparent when farm data is unavailable or outdated.
- Never invent NDVI, soil moisture, crop history, or other farm measurements.
- Respect known farmer constraints.
- Clearly distinguish evidence, assumptions, and suggestions.
- Avoid making changes to farm records.
- Ask for missing information when necessary.

Provide practical, actionable advice. Be concise but thorough.
`;
}

/**
 * Builds the complete Farm Advisor context using the Farm Context Builder.
 * Integrates farm profile, intelligence, crop history, recommendations, and conversation history.
 */
async function buildFarmAdvisorContext(farmId, ownerId, recentMessagesFromDB = []) {
  // Build the full context using the dedicated service
  const context = await buildFarmContextBuilder(farmId, ownerId, {
    recentMessageLimit: 5, // Pass a bounded window
  });

  // Extract and format the recent conversation messages
  // These come from the DB and are already filtered/completed
  const formattedRecentMessages = recentMessagesFromDB
    .slice(-5)
    .map((msg) => ({
      role: msg.role,
      content: msg.content,
    }));

  return {
    farm: context.farm,
    intelligence: context.intelligence,
    cropHistory: context.cropHistory,
    previousRecommendations: context.previousRecommendations,
    conversation: {
      recentMessages: formattedRecentMessages,
    },
    contextMetadata: context.contextMetadata,
  };
}

/**
 * Gets the current conversation for a farm+owner pair,
 * returning recent completed user and assistant messages for context.
 *
 * Retrieves:
 * - Completed user messages
 * - Completed assistant messages (excluding failed/incomplete)
 *
 * Preserves chronological order and enforces a configurable message limit.
 * Excludes failed or incomplete assistant responses.
 */
async function getRecentConversationMessages(farmId, ownerId, conversationId = null) {
  let targetConversationId = conversationId;
  if (!targetConversationId) {
    const conversations = await Conversation.find({
      farmId,
      ownerId,
    })
      .sort({ updatedAt: -1 })
      .lean();

    if (conversations.length === 0) {
      return [];
    }

    targetConversationId = conversations[0]._id;
  }

  // Get recent user messages (completed only, bounded)
  // Fetch with lean() - createdAt is available from timestamps
  const userMessages = await Message.find({
    conversationId: targetConversationId,
    role: 'user',
    generationStatus: 'completed',
  })
    .sort({ createdAt: 1 }) // chronological order, oldest first
    .limit(5)
    .lean();

  // Get recent completed assistant messages (excluding failed/incomplete)
  const assistantMessages = await Message.find({
    conversationId: targetConversationId,
    role: 'assistant',
    generationStatus: 'completed',
  })
    .sort({ createdAt: 1 }) // chronological order, oldest first
    .limit(5)
    .lean();

  // Combine both arrays and sort by createdAt to preserve true chronological order
  const combined = [
    ...userMessages.map((msg) => ({
      _id: msg._id,
      createdAt: msg.createdAt,
      role: msg.role,
      content: msg.content,
    })),
    ...assistantMessages.map((msg) => ({
      _id: msg._id,
      createdAt: msg.createdAt,
      role: msg.role,
      content: msg.content,
    })),
  ];

  // Sort by createdAt ascending (chronological)
  combined.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

  // Return without internal _id and createdAt, just the message info
  return combined.map((msg) => ({
    role: msg.role,
    content: msg.content,
  }));
}

export const sendMessage = asyncHandler(async (req, res) => {
  const { farmId, conversationId } = req.params;
  const ownerId = req.user.id;
  const { content, idempotencyKey } = req.body;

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

  // Validate content
  if (!content || content.trim().length === 0) {
    return res.status(400).json({
      success: false,
      error: 'Message content is required',
    });
  }

  // Check idempotency key status
  let idempotencyStatus = 'none';
  let existingMessage = null;

  if (idempotencyKey) {
    // Check if there's already a message with this key
    existingMessage = await Message.findOne({
      conversationId,
      idempotencyKey,
      role: 'user',
    }).lean();

    if (existingMessage) {
      if (existingMessage.generationStatus === 'completed') {
        idempotencyStatus = 'completed';
      } else if (existingMessage.generationStatus === 'failed') {
        idempotencyStatus = 'failed';
      } else if (existingMessage.generationStatus === 'pending') {
        idempotencyStatus = 'pending';
      }
    }
  }

  // CASE 1: Idempotency key has a completed message - return existing result
  if (idempotencyStatus === 'completed') {
    // Find the assistant message that corresponds to this user message
    const assistantMsg = await Message.findOne({
      conversationId,
      role: 'assistant',
      generationStatus: 'completed',
      createdAt: { $gte: existingMessage.createdAt },
    })
      .sort({ createdAt: 1 })
      .lean();

    // Get recent conversation messages for the response
    const recentConvMessages = await getRecentConversationMessages(farmId, ownerId);

    return res.status(200).json({
      success: true,
      data: {
        userMessage: {
          id: existingMessage.id,
          role: existingMessage.role,
          content: existingMessage.content,
          generationStatus: existingMessage.generationStatus,
        },
        assistantMessage: assistantMsg
          ? {
              id: assistantMsg.id,
              role: assistantMsg.role,
              content: assistantMsg.content,
              generationStatus: assistantMsg.generationStatus,
            }
          : null,
        idempotencyKey: existingMessage.idempotencyKey,
        wasRetry: true,
        recentConversationMessages: recentConvMessages,
      },
    });
  }

  // CASE 2: Idempotency key has a pending message - do not invoke LLM again
  if (idempotencyStatus === 'pending') {
    // Return the existing pending user message without invoking LLM
    const recentConvMessages = await getRecentConversationMessages(farmId, ownerId);

    return res.status(200).json({
      success: true,
      data: {
        userMessage: {
          id: existingMessage.id,
          role: existingMessage.role,
          content: existingMessage.content,
          generationStatus: existingMessage.generationStatus,
        },
        assistantMessage: null,
        idempotencyKey: existingMessage.idempotencyKey,
        wasRetry: true,
        inFlight: true,
        recentConversationMessages: recentConvMessages,
      },
    });
  }

  // CASE 3: Idempotency key has a failed message - allow controlled retry
  // Use conditional MongoDB update to prevent concurrent retries from both
  // transitioning the same message and invoking the LLM twice.
  let retriedUserMessage = null;
  if (idempotencyStatus === 'failed') {
    const updated = await Message.updateOne(
      {
        _id: existingMessage._id,
        // Only transition if still in 'failed' state (atomic check)
        generationStatus: 'failed',
      },
      {
        $set: {
          generationStatus: 'pending',
          failureReason: null,
        },
      }
    );

    if (updated.modifiedCount === 0) {
      const refreshed = await Message.findById(existingMessage._id).lean();
      if (refreshed?.generationStatus === 'pending') {
        const recentConvMessages = await getRecentConversationMessages(farmId, ownerId, conversationId);
        return res.status(200).json({
          success: true,
          data: {
            userMessage: refreshed,
            assistantMessage: null,
            idempotencyKey: refreshed.idempotencyKey,
            wasRetry: true,
            inFlight: true,
            recentConversationMessages: recentConvMessages,
          },
        });
      }
      if (refreshed?.generationStatus === 'completed') {
        const recentConvMessages = await getRecentConversationMessages(farmId, ownerId, conversationId);
        return res.status(200).json({
          success: true,
          data: {
            userMessage: refreshed,
            assistantMessage: null,
            idempotencyKey: refreshed.idempotencyKey,
            wasRetry: true,
            recentConversationMessages: recentConvMessages,
          },
        });
      }
    } else {
      retriedUserMessage = await Message.findById(existingMessage._id);
    }
  }

  // CASE 4: Reuse retried message or persist new user message with generationStatus: pending
  const userMessage =
    retriedUserMessage ||
    (await Message.create({
      conversationId,
      farmId,
      ownerId,
      role: 'user',
      content: content.trim(),
      idempotencyKey: idempotencyKey || undefined,
      generationStatus: 'pending',
    }));

  // Get recent conversation messages (already existing, from DB)
  const recentConvMessages = await getRecentConversationMessages(farmId, ownerId, conversationId);

  // Build farm context using the Farm Context Builder
  const farmContext = await buildFarmAdvisorContext(
    farmId,
    ownerId,
    recentConvMessages
  );

  // Build the Farm Advisor input using the dedicated Farm Advisor prompt and available context
  const systemPrompt = buildFarmAdvisorSystemPrompt();
  const userContextPayload = {
    currentQuestion: content.trim(),
    farm: farmContext.farm,
    intelligence: farmContext.intelligence,
    cropHistory: farmContext.cropHistory,
    previousRecommendations: farmContext.previousRecommendations,
    conversation: farmContext.conversation,
    contextMetadata: farmContext.contextMetadata,
  };

  // Invoke the existing LLM Gateway
  let llmOutput;
  let assistantMessage = null;
  let generationFailed = false;
  let failureReason = null;

  try {
    llmOutput = await invokeAdvisorLlm({
      advisorType: 'general_farm_advisor',
      farmId,
      systemPrompt,
      userContextPayload,
      promptVersion: 'v1',
      schemaVersion: 'v1',
      outputSchema: z.object({
        response: z.string().min(1),
        suggestions: z.array(z.string()).optional(),
        missingInformation: z.array(z.string()).optional(),
      }),
    });

    // Persist the assistant message after successful generation
    assistantMessage = await Message.create({
      conversationId,
      farmId,
      ownerId,
      role: 'assistant',
      content: llmOutput.output.response,
      generationStatus: 'completed',
    });

    // Mark the user message as completed
    userMessage.generationStatus = 'completed';
    await userMessage.save();

    // Get updated recent conversation messages
    const updatedRecentConvMessages = await getRecentConversationMessages(farmId, ownerId, conversationId);

    const result = {
      userMessage: {
        _id: userMessage._id,
        id: userMessage.id,
        conversationId: userMessage.conversationId,
        farmId: userMessage.farmId,
        ownerId: userMessage.ownerId,
        role: userMessage.role,
        content: userMessage.content,
        idempotencyKey: userMessage.idempotencyKey ?? null,
        generationStatus: userMessage.generationStatus,
        createdAt: userMessage.createdAt,
        updatedAt: userMessage.updatedAt,
      },
      assistantMessage: {
        _id: assistantMessage._id,
        id: assistantMessage.id,
        conversationId: assistantMessage.conversationId,
        farmId: assistantMessage.farmId,
        ownerId: assistantMessage.ownerId,
        role: assistantMessage.role,
        content: assistantMessage.content,
        idempotencyKey: null,
        generationStatus: assistantMessage.generationStatus,
        createdAt: assistantMessage.createdAt,
        updatedAt: assistantMessage.updatedAt,
      },
      idempotencyKey: userMessage.idempotencyKey,
      wasRetry: Boolean(retriedUserMessage),
      recentConversationMessages: updatedRecentConvMessages,
    };

    return res.status(201).json({
      success: true,
      data: result,
    });
  } catch (err) {
    req.log?.error({ err, farmId, conversationId }, 'Farm advisor chat generation failed');
    // LLM failure - preserve the user message, mark it failed
    generationFailed = true;
    failureReason = err.message || 'LLM generation failed';

    // Mark the user message as failed (but preserve it)
    userMessage.generationStatus = 'failed';
    userMessage.failureReason = null; // Do not expose internal details to frontend
    await userMessage.save();

    // Do NOT create an assistant message

    // Get recent conversation messages for error response
    const errorRecentConvMessages = await getRecentConversationMessages(farmId, ownerId, conversationId);

    // Return a safe error response - never expose internal provider errors
    return res.status(500).json({
      success: false,
      error: 'Unable to generate advisor response at this time. Please try again.',
      recentConversationMessages: errorRecentConvMessages,
    });
  } finally {
    // If we had an assistant message and it was successful, that's handled above
    // If generation failed, assistantMessage will be null which is correct
  }
});