import logger from '../../utils/logger.js';

/**
 * Logs LLM invocation telemetry without ever logging API keys,
 * authorization headers, full prompts, raw model output, reasoning text, or farmer PII.
 */
export function logLlmInvocation({
  advisorType,
  advisorRunId = null,
  farmId = null,
  provider = 'openrouter',
  attempt = 1,
  failoverOccurred = false,
  configuredModel,
  actualModel = null,
  finishReason = null,
  promptVersion,
  knowledgeBaseVersion = null,
  schemaVersion,
  requestDurationMs,
  inputTokens = null,
  outputTokens = null,
  totalTokens = null,
  providerStatus,
  validationStatus,
  errorCode = null,
}) {
  const payload = {
    advisorType,
    advisorRunId: advisorRunId ? String(advisorRunId) : null,
    farmId: farmId ? String(farmId) : null,
    provider,
    attempt,
    failoverOccurred,
    configuredModel,
    actualModel,
    finishReason,
    promptVersion,
    knowledgeBaseVersion,
    schemaVersion,
    requestDurationMs,
    inputTokens,
    outputTokens,
    totalTokens,
    providerStatus,
    validationStatus,
    errorCode,
  };

  if (validationStatus === 'passed') {
    logger.info(payload, 'Advisor LLM invocation succeeded');
  } else {
    logger.warn(payload, 'Advisor LLM invocation failed or rejected');
  }
}
