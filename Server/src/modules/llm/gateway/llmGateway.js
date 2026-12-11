import { LlmError, LlmTimeoutError, LlmUnavailableError } from '../llmErrors.js';
import { logLlmInvocation } from '../llmLogger.js';
import { evaluateSameProviderRetry } from './retryPolicy.js';
import { shouldFailoverToNextProvider } from './failoverPolicy.js';
import { createProviderRegistry } from './providerRegistry.js';

function sleepWithAbort(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new LlmError(499, 'LLM request cancelled by caller', 'LLM_CANCELLED'));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new LlmError(499, 'LLM request cancelled by caller', 'LLM_CANCELLED'));
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export class LLMGateway {
  constructor({ providerRegistry = null, fetchImpl = fetch, baseBackoffMs = 500 } = {}) {
    this.providerRegistry = providerRegistry || createProviderRegistry({ fetchImpl });
    this.baseBackoffMs = baseBackoffMs;
  }

  async execute({
    advisorType,
    advisorRunId = null,
    farmId = null,
    messages,
    providerChain,
    responseFormat = { type: 'json_object' },
    totalDeadlineMs = 45000,
    signal = null,
    promptVersion = null,
    schemaVersion = null,
    knowledgeBaseVersion = null,
    validator = null,
  }) {
    if (!Array.isArray(providerChain) || providerChain.length === 0) {
      throw new LlmUnavailableError(
        'No configured LLM provider is available (configure OPENROUTER_API_KEY or GEMINI_API_KEY)',
        false,
        { code: 'LLM_NO_CONFIGURED_PROVIDER' }
      );
    }

    const deadlineAt = Date.now() + totalDeadlineMs;
    let lastError = null;
    let failoverOccurred = false;

    for (let providerIdx = 0; providerIdx < providerChain.length; providerIdx += 1) {
      const pConfig = providerChain[providerIdx];
      const hasNextProvider = providerIdx < providerChain.length - 1;
      const adapter = this.providerRegistry.get(pConfig.provider);

      let currentFormat = responseFormat;
      let attempt = 0;

      while (true) {
        if (signal?.aborted) {
          throw new LlmError(499, 'LLM request cancelled by caller', 'LLM_CANCELLED');
        }

        const remainingMs = deadlineAt - Date.now();
        if (remainingMs <= 0) {
          throw lastError || new LlmTimeoutError(totalDeadlineMs);
        }

        const attemptTimeoutMs = Math.min(pConfig.timeoutMs, remainingMs);
        const attemptStart = Date.now();
        let providerResult = null;

        try {
          providerResult = await adapter.generate({
            messages,
            model: pConfig.model,
            temperature: pConfig.temperature ?? 0.2,
            maxOutputTokens: pConfig.maxTokens,
            responseFormat: currentFormat,
            timeoutMs: attemptTimeoutMs,
            signal,
            apiKey: pConfig.apiKey,
            baseUrl: pConfig.baseUrl,
          });

          const validatedOutput = validator
            ? await validator(providerResult)
            : providerResult.content;

          const durationMs = Date.now() - attemptStart;
          logLlmInvocation({
            advisorType,
            advisorRunId,
            farmId,
            provider: pConfig.provider,
            attempt: attempt + 1,
            failoverOccurred,
            configuredModel: pConfig.model,
            actualModel: providerResult.actualModel,
            finishReason: providerResult.finishReason,
            promptVersion,
            knowledgeBaseVersion,
            schemaVersion,
            requestDurationMs: durationMs,
            inputTokens: providerResult.usage.promptTokens,
            outputTokens: providerResult.usage.completionTokens,
            totalTokens: providerResult.usage.totalTokens,
            providerStatus: 'success',
            validationStatus: 'passed',
          });

          return {
            output: validatedOutput,
            providerResult,
            failoverOccurred,
            attemptCount: attempt + 1,
          };
        } catch (err) {
          if (err.isFormatUnsupported && currentFormat) {
            if (deadlineAt - Date.now() > 50) {
              currentFormat = null;
              continue;
            }
            const timeoutErr = new LlmTimeoutError(totalDeadlineMs);
            lastError = timeoutErr;
            throw timeoutErr;
          }

          lastError = err;
          const durationMs = Date.now() - attemptStart;

          logLlmInvocation({
            advisorType,
            advisorRunId,
            farmId,
            provider: pConfig.provider,
            attempt: attempt + 1,
            failoverOccurred,
            configuredModel: pConfig.model,
            actualModel: providerResult?.actualModel || err?.details?.actualModel || null,
            finishReason: providerResult?.finishReason || err?.details?.finishReason || null,
            promptVersion,
            knowledgeBaseVersion,
            schemaVersion,
            requestDurationMs: durationMs,
            inputTokens: providerResult?.usage?.promptTokens ?? err?.details?.usage?.promptTokens ?? null,
            outputTokens:
              providerResult?.usage?.completionTokens ?? err?.details?.usage?.completionTokens ?? null,
            totalTokens: providerResult?.usage?.totalTokens ?? err?.details?.usage?.totalTokens ?? null,
            providerStatus: providerResult ? 'success' : 'error',
            validationStatus: 'failed',
            errorCode: err.code || 'LLM_ERROR',
          });

          const retryDecision = evaluateSameProviderRetry(err, {
            attempt,
            maxRetries: pConfig.maxRetries,
            deadlineAt,
            baseBackoffMs: this.baseBackoffMs,
          });

          if (retryDecision.shouldRetry) {
            attempt += 1;
            await sleepWithAbort(retryDecision.delayMs, signal);
            continue;
          }

          break;
        }
      }

      if (shouldFailoverToNextProvider(lastError, { hasNextProvider, deadlineAt })) {
        failoverOccurred = true;
        continue;
      }

      throw lastError;
    }

    throw lastError || new LlmUnavailableError('All configured LLM providers failed', false);
  }
}
