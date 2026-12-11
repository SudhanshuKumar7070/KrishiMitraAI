import { LLMProvider, normalizeProviderResponse } from './llmProvider.interface.js';
import {
  LlmError,
  LlmQuotaExhaustedError,
  LlmRateLimitError,
  LlmTimeoutError,
  LlmUnavailableError,
  LlmMalformedOutputError,
} from '../llmErrors.js';
import { validateLlmExecutionConfig } from '../llmConfig.js';

export function parseRetryAfterMs(headerVal) {
  if (!headerVal) return null;
  const secs = Number(headerVal);
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const dateMs = Date.parse(headerVal);
  return Number.isNaN(dateMs) ? null : Math.max(0, dateMs - Date.now());
}

function extractUsageMetadata(body) {
  return {
    promptTokens:
      typeof body?.usage?.prompt_tokens === 'number' ? body.usage.prompt_tokens : null,
    completionTokens:
      typeof body?.usage?.completion_tokens === 'number' ? body.usage.completion_tokens : null,
    totalTokens:
      typeof body?.usage?.total_tokens === 'number' ? body.usage.total_tokens : null,
    reasoningTokens:
      typeof body?.usage?.completion_tokens_details?.reasoning_tokens === 'number'
        ? body.usage.completion_tokens_details.reasoning_tokens
        : null,
  };
}

function buildErrorDetails({
  httpStatus = null,
  requestedModel,
  actualModel = null,
  finishReason = null,
  usage = null,
  retryable = false,
  providerErrorCategory = null,
  hasMessageContent = null,
  hasReasoning = null,
}) {
  return {
    provider: 'openrouter',
    httpStatus,
    requestedModel,
    actualModel,
    finishReason,
    usage,
    retryable,
    providerErrorCategory,
    hasMessageContent,
    hasReasoning,
  };
}

export class OpenRouterProvider extends LLMProvider {
  constructor({ fetchImpl = fetch, apiKey = '', baseUrl = 'https://openrouter.ai/api/v1' } = {}) {
    super();
    this.fetchImpl = fetchImpl || fetch;
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  /**
   * Executes a single OpenRouter HTTP attempt and returns a normalized response or typed LlmError.
   * Retry and failover orchestration belong exclusively to LLMGateway.
   */
  async generate({
    messages,
    model,
    temperature = 0.2,
    maxOutputTokens = 2500,
    responseFormat = { type: 'json_object' },
    timeoutMs = 30000,
    signal = null,
    apiKey = this.apiKey,
    baseUrl = this.baseUrl,
  }) {
    if (!apiKey) {
      throw new LlmUnavailableError('OPENROUTER_API_KEY is not configured', false, {
        code: 'LLM_MISSING_CREDENTIALS',
        details: buildErrorDetails({
          requestedModel: model,
          retryable: false,
          providerErrorCategory: 'missing_credentials',
        }),
      });
    }

    validateLlmExecutionConfig({ maxTokens: maxOutputTokens, timeoutMs, maxRetries: 0 });

    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        throw new LlmError(499, 'LLM request cancelled by caller', 'LLM_CANCELLED', {
          retryable: false,
          details: buildErrorDetails({ requestedModel: model, providerErrorCategory: 'cancelled' }),
        });
      }
      signal.addEventListener('abort', onParentAbort, { once: true });
    }

    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startTime = Date.now();

    const requestBody = {
      model,
      messages,
      temperature,
      max_tokens: maxOutputTokens,
      ...(responseFormat ? { response_format: responseFormat } : {}),
    };

    try {
      const response = await this.fetchImpl(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'HTTP-Referer': 'https://krishimitra.ai',
          'X-Title': 'Krishimitra AI',
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      const latencyMs = Date.now() - startTime;
      const body = await response.json().catch(() => null);
      const actualModel = body?.model || model;
      const usage = extractUsageMetadata(body);
      const requestId = body?.id || response.headers?.get?.('x-request-id') || null;

      if (response.status === 429) {
        const errMsg = body?.error?.message || 'OpenRouter rate limit reached';
        if (/daily|quota|limit exceeded/i.test(errMsg)) {
          throw new LlmQuotaExhaustedError(
            errMsg,
            buildErrorDetails({
              httpStatus: 429,
              requestedModel: model,
              actualModel,
              usage,
              retryable: false,
              providerErrorCategory: 'quota_exhausted',
            })
          );
        }
        throw new LlmRateLimitError(errMsg, {
          retryAfterMs: parseRetryAfterMs(response.headers?.get?.('retry-after')),
          details: buildErrorDetails({
            httpStatus: 429,
            requestedModel: model,
            actualModel,
            usage,
            retryable: false,
            providerErrorCategory: 'rate_limited',
          }),
        });
      }

      if (response.status === 401) {
        throw new LlmUnavailableError(
          'OpenRouter authentication failed: invalid or missing API key',
          false,
          {
            code: 'LLM_AUTH_ERROR',
            details: buildErrorDetails({
              httpStatus: 401,
              requestedModel: model,
              actualModel,
              retryable: false,
              providerErrorCategory: 'authentication_error',
            }),
          }
        );
      }

      if (response.status === 402) {
        throw new LlmUnavailableError('OpenRouter account has insufficient credits', false, {
          code: 'LLM_INSUFFICIENT_CREDITS',
          details: buildErrorDetails({
            httpStatus: 402,
            requestedModel: model,
            actualModel,
            retryable: false,
            providerErrorCategory: 'insufficient_credits',
          }),
        });
      }

      if (response.status === 403) {
        throw new LlmUnavailableError('OpenRouter account restricted or model access denied', false, {
          code: 'LLM_ACCESS_DENIED',
          details: buildErrorDetails({
            httpStatus: 403,
            requestedModel: model,
            actualModel,
            retryable: false,
            providerErrorCategory: 'access_denied',
          }),
        });
      }

      if (response.status === 400 && responseFormat) {
        const errMsg = body?.error?.message || '';
        if (/response_format|json_schema|structured/i.test(errMsg)) {
          const unsupportedErr = new Error('RESPONSE_FORMAT_UNSUPPORTED');
          unsupportedErr.isFormatUnsupported = true;
          throw unsupportedErr;
        }
      }

      if (response.status === 400) {
        const errMsg = body?.error?.message || 'OpenRouter rejected invalid request';
        throw new LlmError(400, errMsg, 'LLM_INVALID_REQUEST', {
          retryable: false,
          details: buildErrorDetails({
            httpStatus: 400,
            requestedModel: model,
            actualModel,
            retryable: false,
            providerErrorCategory: 'invalid_request',
          }),
        });
      }

      if (!response.ok) {
        const errMsg = body?.error?.message || `OpenRouter returned HTTP ${response.status}`;
        const isTransient = response.status >= 500;
        throw new LlmUnavailableError(errMsg, isTransient, {
          details: buildErrorDetails({
            httpStatus: response.status,
            requestedModel: model,
            actualModel,
            usage,
            retryable: isTransient,
            providerErrorCategory: isTransient ? 'provider_server_error' : 'provider_error',
          }),
        });
      }

      if (!body || typeof body !== 'object') {
        throw new LlmMalformedOutputError(
          'OpenRouter returned non-JSON or empty response body',
          buildErrorDetails({
            httpStatus: response.status,
            requestedModel: model,
            actualModel,
            retryable: false,
            providerErrorCategory: 'unexpected_response_structure',
          }),
          { code: 'LLM_UNEXPECTED_RESPONSE', retryable: false }
        );
      }

      if (body.error) {
        const errMsg = body.error.message || 'OpenRouter returned provider error payload';
        throw new LlmUnavailableError(errMsg, true, {
          details: buildErrorDetails({
            httpStatus: response.status,
            requestedModel: model,
            actualModel,
            usage,
            retryable: true,
            providerErrorCategory: 'provider_reported_error',
          }),
        });
      }

      if (!Array.isArray(body.choices) || body.choices.length === 0) {
        throw new LlmMalformedOutputError(
          'OpenRouter response missing choices',
          buildErrorDetails({
            httpStatus: response.status,
            requestedModel: model,
            actualModel,
            usage,
            retryable: false,
            providerErrorCategory: 'missing_choices',
          }),
          { code: 'LLM_MISSING_CHOICES', retryable: false }
        );
      }

      const choice = body.choices[0];
      const finishReason = choice?.finish_reason ?? null;
      const message = choice?.message;

      if (!message || typeof message !== 'object') {
        throw new LlmMalformedOutputError(
          'OpenRouter response missing choices[0].message',
          buildErrorDetails({
            httpStatus: response.status,
            requestedModel: model,
            actualModel,
            finishReason,
            usage,
            retryable: false,
            providerErrorCategory: 'missing_message',
          }),
          { code: 'LLM_MISSING_MESSAGE', retryable: false }
        );
      }

      const hasContentField =
        Object.prototype.hasOwnProperty.call(message, 'content') &&
        message.content !== null &&
        message.content !== undefined;
      const hasNonEmptyContent =
        typeof message.content === 'string' && message.content.trim().length > 0;
      const hasReasoning = Boolean(
        (typeof message.reasoning === 'string' && message.reasoning.trim().length > 0) ||
          (typeof usage.reasoningTokens === 'number' && usage.reasoningTokens > 0)
      );

      if (finishReason === 'content_filter') {
        throw new LlmError(
          502,
          'OpenRouter response was blocked by content_filter',
          'LLM_CONTENT_FILTERED',
          {
            retryable: false,
            details: buildErrorDetails({
              httpStatus: response.status,
              requestedModel: model,
              actualModel,
              finishReason,
              usage,
              retryable: false,
              providerErrorCategory: 'content_filter',
              hasMessageContent: hasContentField,
              hasReasoning,
            }),
          }
        );
      }

      if (
        finishReason === 'tool_calls' ||
        (Array.isArray(message.tool_calls) && message.tool_calls.length > 0 && !hasNonEmptyContent)
      ) {
        throw new LlmMalformedOutputError(
          'OpenRouter returned unexpected tool_calls instead of JSON content',
          buildErrorDetails({
            httpStatus: response.status,
            requestedModel: model,
            actualModel,
            finishReason,
            usage,
            retryable: false,
            providerErrorCategory: 'unexpected_tool_calls',
            hasMessageContent: hasContentField,
            hasReasoning,
          }),
          { code: 'LLM_UNEXPECTED_TOOL_CALLS', retryable: false }
        );
      }

      if (finishReason === 'length') {
        throw new LlmMalformedOutputError(
          'OpenRouter response truncated due to max_tokens (finish_reason: length)',
          buildErrorDetails({
            httpStatus: response.status,
            requestedModel: model,
            actualModel,
            finishReason,
            usage,
            retryable: false,
            providerErrorCategory: hasReasoning ? 'reasoning_token_truncation' : 'token_truncation',
            hasMessageContent: hasContentField,
            hasReasoning,
          }),
          { code: 'LLM_TOKEN_TRUNCATED', retryable: false }
        );
      }

      if (!hasNonEmptyContent) {
        const code = hasReasoning
          ? 'LLM_REASONING_ONLY'
          : hasContentField
            ? 'LLM_EMPTY_CONTENT'
            : 'LLM_MISSING_CONTENT';
        const category = hasReasoning
          ? 'reasoning_only_response'
          : hasContentField
            ? 'empty_content'
            : 'missing_content';
        throw new LlmMalformedOutputError(
          `OpenRouter response missing usable choices[0].message.content (${category})`,
          buildErrorDetails({
            httpStatus: response.status,
            requestedModel: model,
            actualModel,
            finishReason,
            usage,
            retryable: false,
            providerErrorCategory: category,
            hasMessageContent: hasContentField,
            hasReasoning,
          }),
          { code, retryable: false }
        );
      }

      return normalizeProviderResponse({
        content: message.content,
        requestedModel: model,
        actualModel,
        provider: 'openrouter',
        finishReason,
        usage,
        metadata: { requestId, latencyMs },
      });
    } catch (err) {
      if (err.isFormatUnsupported) throw err;
      if (err.name === 'AbortError') {
        if (signal?.aborted) {
          throw new LlmError(499, 'LLM request cancelled by caller', 'LLM_CANCELLED', {
            retryable: false,
            details: buildErrorDetails({ requestedModel: model, providerErrorCategory: 'cancelled' }),
          });
        }
        throw new LlmTimeoutError(
          timeoutMs,
          buildErrorDetails({
            requestedModel: model,
            retryable: true,
            providerErrorCategory: 'timeout',
          })
        );
      }
      if (err.statusCode) {
        throw err;
      }
      throw new LlmUnavailableError(`OpenRouter network error: ${err.message}`, true, {
        details: buildErrorDetails({
          requestedModel: model,
          retryable: true,
          providerErrorCategory: 'network_error',
        }),
      });
    } finally {
      clearTimeout(timer);
      if (signal) {
        signal.removeEventListener('abort', onParentAbort);
      }
    }
  }
}
