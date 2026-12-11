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
import { parseRetryAfterMs } from './openRouter.provider.js';

function normalizeGeminiFinishReason(raw) {
  if (!raw) return null;
  const upper = String(raw).toUpperCase();
  if (upper === 'STOP') return 'stop';
  if (upper === 'MAX_TOKENS') return 'length';
  if (['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(upper)) {
    return 'content_filter';
  }
  return upper.toLowerCase();
}

function buildGeminiPayload({ messages, temperature, maxOutputTokens, responseFormat }) {
  const systemParts = [];
  const contents = [];

  for (const msg of messages || []) {
    if (!msg || typeof msg.content !== 'string') continue;
    if (msg.role === 'system') {
      systemParts.push({ text: msg.content });
    } else {
      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content }],
      });
    }
  }

  const generationConfig = {
    temperature,
    maxOutputTokens,
    ...(responseFormat?.type === 'json_object' ? { responseMimeType: 'application/json' } : {}),
  };

  return {
    ...(systemParts.length > 0 ? { systemInstruction: { parts: systemParts } } : {}),
    contents,
    generationConfig,
  };
}

function buildGeminiErrorDetails({
  httpStatus = null,
  requestedModel,
  actualModel = null,
  finishReason = null,
  usage = null,
  retryable = false,
  providerErrorCategory = null,
}) {
  return {
    provider: 'gemini',
    httpStatus,
    requestedModel,
    actualModel,
    finishReason,
    usage,
    retryable,
    providerErrorCategory,
  };
}

export class GeminiProvider extends LLMProvider {
  constructor({
    fetchImpl = fetch,
    apiKey = '',
    baseUrl = 'https://generativelanguage.googleapis.com/v1beta',
  } = {}) {
    super();
    this.fetchImpl = fetchImpl || fetch;
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async generate({
    messages,
    model = 'gemini-3.5-flash-lite',
    temperature = 0.2,
    maxOutputTokens = 2500,
    responseFormat = { type: 'json_object' },
    timeoutMs = 20000,
    signal = null,
    apiKey = this.apiKey,
    baseUrl = this.baseUrl,
  }) {
    if (!apiKey) {
      throw new LlmUnavailableError('GEMINI_API_KEY is not configured', false, {
        code: 'LLM_MISSING_CREDENTIALS',
        details: buildGeminiErrorDetails({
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
          details: buildGeminiErrorDetails({
            requestedModel: model,
            providerErrorCategory: 'cancelled',
          }),
        });
      }
      signal.addEventListener('abort', onParentAbort, { once: true });
    }

    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startTime = Date.now();
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const endpoint = `${cleanBase}/models/${encodeURIComponent(model)}:generateContent`;

    try {
      const response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(
          buildGeminiPayload({ messages, temperature, maxOutputTokens, responseFormat })
        ),
        signal: controller.signal,
      });

      const latencyMs = Date.now() - startTime;
      const body = await response.json().catch(() => null);
      const actualModel = body?.modelVersion || model;
      const usage = {
        promptTokens: body?.usageMetadata?.promptTokenCount ?? null,
        completionTokens: body?.usageMetadata?.candidatesTokenCount ?? null,
        totalTokens: body?.usageMetadata?.totalTokenCount ?? null,
        reasoningTokens: body?.usageMetadata?.thoughtsTokenCount ?? null,
      };
      const requestId = response.headers?.get?.('x-request-id') || null;

      if (response.status === 429) {
        const errMsg = body?.error?.message || 'Gemini API rate limit or quota exceeded';
        if (/daily|quota/i.test(errMsg)) {
          throw new LlmQuotaExhaustedError(
            errMsg,
            buildGeminiErrorDetails({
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
          details: buildGeminiErrorDetails({
            httpStatus: 429,
            requestedModel: model,
            actualModel,
            usage,
            retryable: false,
            providerErrorCategory: 'rate_limited',
          }),
        });
      }

      if (response.status === 401 || response.status === 403) {
        const isAuth = response.status === 401;
        throw new LlmUnavailableError(
          body?.error?.message || 'Gemini API authentication or access denied',
          false,
          {
            code: isAuth ? 'LLM_AUTH_ERROR' : 'LLM_ACCESS_DENIED',
            details: buildGeminiErrorDetails({
              httpStatus: response.status,
              requestedModel: model,
              actualModel,
              retryable: false,
              providerErrorCategory: isAuth ? 'authentication_error' : 'access_denied',
            }),
          }
        );
      }

      if (response.status === 400 && responseFormat) {
        const errMsg = body?.error?.message || '';
        if (/response_mime_type|responseMimeType|json/i.test(errMsg)) {
          const unsupportedErr = new Error('RESPONSE_FORMAT_UNSUPPORTED');
          unsupportedErr.isFormatUnsupported = true;
          throw unsupportedErr;
        }
      }

      if (response.status === 400) {
        throw new LlmError(400, body?.error?.message || 'Gemini rejected invalid request', 'LLM_INVALID_REQUEST', {
          retryable: false,
          details: buildGeminiErrorDetails({
            httpStatus: 400,
            requestedModel: model,
            actualModel,
            retryable: false,
            providerErrorCategory: 'invalid_request',
          }),
        });
      }

      if (!response.ok) {
        const errMsg = body?.error?.message || `Gemini returned HTTP ${response.status}`;
        const isTransient = response.status >= 500;
        throw new LlmUnavailableError(errMsg, isTransient, {
          details: buildGeminiErrorDetails({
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
          'Gemini returned non-JSON or empty response body',
          buildGeminiErrorDetails({
            httpStatus: response.status,
            requestedModel: model,
            actualModel,
            providerErrorCategory: 'unexpected_response_structure',
          }),
          { code: 'LLM_UNEXPECTED_RESPONSE', retryable: false }
        );
      }

      if (body.promptFeedback?.blockReason) {
        throw new LlmError(
          502,
          `Gemini prompt blocked: ${body.promptFeedback.blockReason}`,
          'LLM_CONTENT_FILTERED',
          {
            retryable: false,
            details: buildGeminiErrorDetails({
              httpStatus: response.status,
              requestedModel: model,
              actualModel,
              finishReason: 'content_filter',
              usage,
              providerErrorCategory: 'content_filter',
            }),
          }
        );
      }

      if (!Array.isArray(body.candidates) || body.candidates.length === 0) {
        throw new LlmMalformedOutputError(
          'Gemini response missing candidates',
          buildGeminiErrorDetails({
            httpStatus: response.status,
            requestedModel: model,
            actualModel,
            usage,
            providerErrorCategory: 'missing_candidates',
          }),
          { code: 'LLM_MISSING_CHOICES', retryable: false }
        );
      }

      const candidate = body.candidates[0];
      const finishReason = normalizeGeminiFinishReason(candidate?.finishReason);

      if (finishReason === 'content_filter') {
        throw new LlmError(502, 'Gemini candidate was blocked by safety/content filter', 'LLM_CONTENT_FILTERED', {
          retryable: false,
          details: buildGeminiErrorDetails({
            httpStatus: response.status,
            requestedModel: model,
            actualModel,
            finishReason,
            usage,
            providerErrorCategory: 'content_filter',
          }),
        });
      }

      if (finishReason === 'length') {
        throw new LlmMalformedOutputError(
          'Gemini response truncated due to maxOutputTokens (MAX_TOKENS)',
          buildGeminiErrorDetails({
            httpStatus: response.status,
            requestedModel: model,
            actualModel,
            finishReason,
            usage,
            providerErrorCategory: 'token_truncation',
          }),
          { code: 'LLM_TOKEN_TRUNCATED', retryable: false }
        );
      }

      const parts = candidate?.content?.parts;
      if (!Array.isArray(parts)) {
        throw new LlmMalformedOutputError(
          'Gemini candidate missing content.parts',
          buildGeminiErrorDetails({
            httpStatus: response.status,
            requestedModel: model,
            actualModel,
            finishReason,
            usage,
            providerErrorCategory: 'missing_content',
          }),
          { code: 'LLM_MISSING_CONTENT', retryable: false }
        );
      }

      const text = parts
        .filter((p) => typeof p?.text === 'string' && !p?.thought)
        .map((p) => p.text)
        .join('')
        .trim();

      if (!text) {
        throw new LlmMalformedOutputError(
          'Gemini candidate returned empty text content',
          buildGeminiErrorDetails({
            httpStatus: response.status,
            requestedModel: model,
            actualModel,
            finishReason,
            usage,
            providerErrorCategory: 'empty_content',
          }),
          { code: 'LLM_EMPTY_CONTENT', retryable: false }
        );
      }

      return normalizeProviderResponse({
        content: text,
        requestedModel: model,
        actualModel,
        provider: 'gemini',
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
            details: buildGeminiErrorDetails({
              requestedModel: model,
              providerErrorCategory: 'cancelled',
            }),
          });
        }
        throw new LlmTimeoutError(
          timeoutMs,
          buildGeminiErrorDetails({
            requestedModel: model,
            retryable: true,
            providerErrorCategory: 'timeout',
          })
        );
      }
      if (err.statusCode) {
        throw err;
      }
      throw new LlmUnavailableError(`Gemini network error: ${err.message}`, true, {
        details: buildGeminiErrorDetails({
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
