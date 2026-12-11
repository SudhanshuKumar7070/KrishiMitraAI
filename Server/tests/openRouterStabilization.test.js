import { jest, describe, it, expect } from '@jest/globals';
import { OpenRouterProvider } from '../src/modules/llm/providers/openRouter.provider.js';
import { LLMGateway } from '../src/modules/llm/gateway/llmGateway.js';
import { validateLlmExecutionConfig } from '../src/modules/llm/llmConfig.js';
import {
  LlmError,
  LlmMalformedOutputError,
  LlmRateLimitError,
  LlmTimeoutError,
  LlmUnavailableError,
} from '../src/modules/llm/llmErrors.js';

function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json', ...headers }),
    json: async () => body,
  };
}

function makeChain({ timeoutMs = 5000, maxRetries = 2 } = {}) {
  return [
    {
      provider: 'openrouter',
      enabled: true,
      apiKey: 'sk-or-test-key',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'openrouter/free',
      temperature: 0.2,
      maxTokens: 2500,
      timeoutMs,
      maxRetries,
    },
  ];
}

const MESSAGES = [{ role: 'user', content: 'Evaluate farm' }];

describe('Phase 1 — OpenRouter Execution Stabilization (via Provider + Gateway)', () => {
  describe('Response Inspection & Finish Reason Classification', () => {
    it('succeeds on valid content with finish_reason: stop and missing usage metadata', async () => {
      const fetchMock = jest.fn(async () =>
        jsonResponse({
          model: 'google/gemma-3-27b-it:free',
          choices: [{ finish_reason: 'stop', message: { content: '{"status":"ok"}' } }],
        })
      );
      const provider = new OpenRouterProvider({ fetchImpl: fetchMock });
      const res = await provider.generate({
        baseUrl: 'https://openrouter.ai/api/v1',
        apiKey: 'sk-or-test-key',
        model: 'openrouter/free',
        messages: MESSAGES,
      });

      expect(res.content).toBe('{"status":"ok"}');
      expect(res.actualModel).toBe('google/gemma-3-27b-it:free');
      expect(res.finishReason).toBe('stop');
      expect(res.provider).toBe('openrouter');
      expect(res.usage).toEqual({
        promptTokens: null,
        completionTokens: null,
        totalTokens: null,
        reasoningTokens: null,
        inputTokens: null,
        outputTokens: null,
      });
    });

    it('handles missing or unknown finish_reason safely when valid content is present', async () => {
      const fetchMock = jest.fn(async () =>
        jsonResponse({
          model: 'openrouter/free',
          choices: [{ finish_reason: 'custom_unknown', message: { content: '{"ok":true}' } }],
        })
      );
      const provider = new OpenRouterProvider({ fetchImpl: fetchMock });
      const res = await provider.generate({
        baseUrl: 'https://openrouter.ai/api/v1',
        apiKey: 'sk-or-test-key',
        model: 'openrouter/free',
        messages: MESSAGES,
      });
      expect(res.finishReason).toBe('custom_unknown');
      expect(res.content).toBe('{"ok":true}');
    });

    it.each([
      ['missing choices', { model: 'm1', choices: [] }, 'LLM_MISSING_CHOICES'],
      ['missing message', { model: 'm1', choices: [{ finish_reason: 'stop' }] }, 'LLM_MISSING_MESSAGE'],
      [
        'missing content',
        { model: 'm1', choices: [{ finish_reason: 'stop', message: {} }] },
        'LLM_MISSING_CONTENT',
      ],
      [
        'empty content',
        { model: 'm1', choices: [{ finish_reason: 'stop', message: { content: '   ' } }] },
        'LLM_EMPTY_CONTENT',
      ],
      [
        'reasoning-only response',
        {
          model: 'meta/muse-ember-1.1:free',
          choices: [{ finish_reason: 'stop', message: { content: '', reasoning: 'Thinking...' } }],
          usage: {
            prompt_tokens: 10,
            completion_tokens: 48,
            completion_tokens_details: { reasoning_tokens: 48 },
          },
        },
        'LLM_REASONING_ONLY',
      ],
      [
        'finish_reason: length (token truncation)',
        {
          model: 'meta/muse-ember-1.1:free',
          choices: [{ finish_reason: 'length', message: { content: '{"partial":' } }],
          usage: {
            prompt_tokens: 100,
            completion_tokens: 2500,
            completion_tokens_details: { reasoning_tokens: 2450 },
          },
        },
        'LLM_TOKEN_TRUNCATED',
      ],
    ])('classifies %s as %s with diagnostic metadata', async (_label, body, expectedCode) => {
      const fetchMock = jest.fn(async () => jsonResponse(body));
      const provider = new OpenRouterProvider({ fetchImpl: fetchMock });

      let caught;
      try {
        await provider.generate({
          baseUrl: 'https://openrouter.ai/api/v1',
          apiKey: 'sk-or-test-key',
          model: 'openrouter/free',
          messages: MESSAGES,
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(LlmMalformedOutputError);
      expect(caught.code).toBe(expectedCode);
      expect(caught.details.requestedModel).toBe('openrouter/free');
      expect(caught.details.actualModel).toBe(body.model);
    });

    it('rejects finish_reason: content_filter without retrying', async () => {
      const fetchMock = jest.fn(async () =>
        jsonResponse({
          model: 'm1',
          choices: [{ finish_reason: 'content_filter', message: { content: '' } }],
        })
      );
      const gateway = new LLMGateway({ fetchImpl: fetchMock, baseBackoffMs: 5 });

      await expect(
        gateway.execute({
          advisorType: 'soil_health',
          messages: MESSAGES,
          providerChain: makeChain(),
        })
      ).rejects.toMatchObject({
        code: 'LLM_CONTENT_FILTERED',
        retryable: false,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('rejects unexpected tool_calls without retrying', async () => {
      const fetchMock = jest.fn(async () =>
        jsonResponse({
          model: 'm1',
          choices: [
            {
              finish_reason: 'tool_calls',
              message: { content: null, tool_calls: [{ id: 't1', type: 'function' }] },
            },
          ],
        })
      );
      const gateway = new LLMGateway({ fetchImpl: fetchMock, baseBackoffMs: 5 });

      await expect(
        gateway.execute({
          advisorType: 'soil_health',
          messages: MESSAGES,
          providerChain: makeChain(),
        })
      ).rejects.toMatchObject({
        code: 'LLM_UNEXPECTED_TOOL_CALLS',
        retryable: false,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('Retry Policy, Retry-After, & Request Deadline', () => {
    it('retries network failure, timeout, and HTTP 503 then succeeds', async () => {
      const netFetch = jest
        .fn()
        .mockRejectedValueOnce(new Error('ECONNRESET'))
        .mockResolvedValueOnce(
          jsonResponse({
            model: 'm1',
            choices: [{ finish_reason: 'stop', message: { content: '{"ok":1}' } }],
          })
        );
      const g1 = new LLMGateway({ fetchImpl: netFetch, baseBackoffMs: 5 });
      const r1 = await g1.execute({
        advisorType: 'soil_health',
        messages: MESSAGES,
        providerChain: makeChain(),
      });
      expect(r1.output).toBe('{"ok":1}');
      expect(netFetch).toHaveBeenCalledTimes(2);

      const abortErr = new Error('aborted');
      abortErr.name = 'AbortError';
      const timeoutFetch = jest
        .fn()
        .mockRejectedValueOnce(abortErr)
        .mockResolvedValueOnce(
          jsonResponse({
            model: 'm1',
            choices: [{ finish_reason: 'stop', message: { content: '{"ok":2}' } }],
          })
        );
      const g2 = new LLMGateway({ fetchImpl: timeoutFetch, baseBackoffMs: 5 });
      const r2 = await g2.execute({
        advisorType: 'soil_health',
        messages: MESSAGES,
        providerChain: makeChain(),
      });
      expect(r2.output).toBe('{"ok":2}');
      expect(timeoutFetch).toHaveBeenCalledTimes(2);

      const s503Fetch = jest
        .fn()
        .mockResolvedValueOnce(jsonResponse({ error: { message: 'upstream busy' } }, { status: 503 }))
        .mockResolvedValueOnce(
          jsonResponse({
            model: 'm1',
            choices: [{ finish_reason: 'stop', message: { content: '{"ok":3}' } }],
          })
        );
      const g3 = new LLMGateway({ fetchImpl: s503Fetch, baseBackoffMs: 5 });
      const r3 = await g3.execute({
        advisorType: 'soil_health',
        messages: MESSAGES,
        providerChain: makeChain(),
      });
      expect(r3.output).toBe('{"ok":3}');
      expect(s503Fetch).toHaveBeenCalledTimes(2);
    });

    it('honors HTTP 429 Retry-After seconds and HTTP-date when within deadline', async () => {
      const secFetch = jest
        .fn()
        .mockResolvedValueOnce(
          jsonResponse({ error: { message: 'Slow down' } }, { status: 429, headers: { 'retry-after': '0' } })
        )
        .mockResolvedValueOnce(
          jsonResponse({
            model: 'm1',
            choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }],
          })
        );
      const g1 = new LLMGateway({ fetchImpl: secFetch, baseBackoffMs: 5 });
      const res1 = await g1.execute({
        advisorType: 'soil_health',
        messages: MESSAGES,
        providerChain: makeChain(),
      });
      expect(res1.output).toBe('{"ok":true}');
      expect(secFetch).toHaveBeenCalledTimes(2);

      const futureDate = new Date(Date.now() + 60_000).toUTCString();
      const dateFetch = jest.fn(async () =>
        jsonResponse(
          { error: { message: 'Slow down' } },
          { status: 429, headers: { 'retry-after': futureDate } }
        )
      );
      const g2 = new LLMGateway({ fetchImpl: dateFetch, baseBackoffMs: 5 });
      await expect(
        g2.execute({
          advisorType: 'soil_health',
          messages: MESSAGES,
          providerChain: makeChain({ timeoutMs: 200 }),
          totalDeadlineMs: 200,
        })
      ).rejects.toBeInstanceOf(LlmRateLimitError);
      expect(dateFetch).toHaveBeenCalledTimes(1);
    });

    it('does not retry 400 invalid request, 401, 402, or 403', async () => {
      for (const [status, expectedCode] of [
        [400, 'LLM_INVALID_REQUEST'],
        [401, 'LLM_AUTH_ERROR'],
        [402, 'LLM_INSUFFICIENT_CREDITS'],
        [403, 'LLM_ACCESS_DENIED'],
      ]) {
        const fetchMock = jest.fn(async () =>
          jsonResponse({ error: { message: 'rejected' } }, { status })
        );
        const gateway = new LLMGateway({ fetchImpl: fetchMock, baseBackoffMs: 5 });
        await expect(
          gateway.execute({
            advisorType: 'soil_health',
            messages: MESSAGES,
            providerChain: makeChain(),
          })
        ).rejects.toMatchObject({
          code: expectedCode,
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);
      }
    });

    it('exhausts retry budget (maxRetries=2 -> 3 total attempts) and enforces overall deadline', async () => {
      const always503 = jest.fn(async () =>
        jsonResponse({ error: { message: 'down' } }, { status: 503 })
      );
      const gateway = new LLMGateway({ fetchImpl: always503, baseBackoffMs: 5 });

      await expect(
        gateway.execute({
          advisorType: 'soil_health',
          messages: MESSAGES,
          providerChain: makeChain(),
        })
      ).rejects.toBeInstanceOf(LlmUnavailableError);
      expect(always503).toHaveBeenCalledTimes(3);

      const slowTimeout = jest.fn(async () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      });
      const tightGateway = new LLMGateway({ fetchImpl: slowTimeout, baseBackoffMs: 200 });
      await expect(
        tightGateway.execute({
          advisorType: 'soil_health',
          messages: MESSAGES,
          providerChain: makeChain({ timeoutMs: 100, maxRetries: 2 }),
          totalDeadlineMs: 100,
        })
      ).rejects.toBeInstanceOf(LlmTimeoutError);
      expect(slowTimeout).toHaveBeenCalledTimes(1);
    });

    it('validates output token, timeout, and retry configuration', () => {
      expect(() =>
        validateLlmExecutionConfig({ maxTokens: 0, timeoutMs: 5000, maxRetries: 2 })
      ).toThrow(LlmError);
      expect(() =>
        validateLlmExecutionConfig({ maxTokens: -10, timeoutMs: 5000, maxRetries: 2 })
      ).toThrow(LlmError);
      expect(() =>
        validateLlmExecutionConfig({ maxTokens: Number.NaN, timeoutMs: 5000, maxRetries: 2 })
      ).toThrow(LlmError);
      expect(() =>
        validateLlmExecutionConfig({ maxTokens: 2500, timeoutMs: 0, maxRetries: 2 })
      ).toThrow(LlmError);
      expect(() =>
        validateLlmExecutionConfig({ maxTokens: 2500, timeoutMs: 5000, maxRetries: -1 })
      ).toThrow(LlmError);
    });
  });
});
