export class LLMProvider {
  // eslint-disable-next-line no-unused-vars
  async generate({
    messages,
    model,
    temperature,
    maxOutputTokens,
    responseFormat,
    timeoutMs,
    signal,
  }) {
    throw new Error('LLMProvider.generate() must be implemented by subclass');
  }
}

export function normalizeProviderResponse({
  content,
  requestedModel,
  actualModel,
  provider,
  finishReason = null,
  usage = {},
  metadata = {},
}) {
  const promptTokens = typeof usage.promptTokens === 'number' ? usage.promptTokens : null;
  const completionTokens =
    typeof usage.completionTokens === 'number' ? usage.completionTokens : null;
  const totalTokens =
    typeof usage.totalTokens === 'number'
      ? usage.totalTokens
      : promptTokens !== null && completionTokens !== null
        ? promptTokens + completionTokens
        : null;

  return {
    content,
    requestedModel,
    actualModel: actualModel || requestedModel,
    provider,
    finishReason,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens,
      reasoningTokens: typeof usage.reasoningTokens === 'number' ? usage.reasoningTokens : null,
      // Backward-compatible aliases
      inputTokens: promptTokens,
      outputTokens: completionTokens,
    },
    metadata: {
      requestId: metadata.requestId || null,
      latencyMs: typeof metadata.latencyMs === 'number' ? metadata.latencyMs : 0,
    },
  };
}
