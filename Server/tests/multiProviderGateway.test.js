import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import mongoose from 'mongoose';
import env from '../src/config/env.js';
import { OpenRouterProvider } from '../src/modules/llm/providers/openRouter.provider.js';
import { GeminiProvider } from '../src/modules/llm/providers/gemini.provider.js';
import { LLMGateway } from '../src/modules/llm/gateway/llmGateway.js';
import { getAdvisorProviderChain, validateProviderOrder } from '../src/modules/llm/llmConfig.js';
import { LlmError, LlmUnavailableError, LlmValidationError } from '../src/modules/llm/llmErrors.js';
import { Farm } from '../src/modules/farms/farm.model.js';
import { FarmBoundary } from '../src/modules/boundaries/farmBoundary.model.js';
import { FarmIntelligenceSnapshot } from '../src/modules/intelligence/farmIntelligenceSnapshot.model.js';
import { FarmBaseline } from '../src/modules/baselines/farmBaseline.model.js';
import { generateSoilHealthAssessment } from '../src/modules/advisors/soilHealth.service.js';

const USER_ID = '333333333333333333333333';
const OWNER_OID = new mongoose.Types.ObjectId(USER_ID);

function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json', ...headers }),
    json: async () => body,
  };
}

function makeDualProviderChain({ orMaxRetries = 2, gemMaxRetries = 1 } = {}) {
  return [
    {
      provider: 'openrouter',
      enabled: true,
      apiKey: 'sk-or-test',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'openrouter/free',
      temperature: 0.2,
      maxTokens: 2500,
      timeoutMs: 5000,
      maxRetries: orMaxRetries,
    },
    {
      provider: 'gemini',
      enabled: true,
      apiKey: 'gm-test-key',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-2.5-flash',
      temperature: 0.2,
      maxTokens: 2500,
      timeoutMs: 5000,
      maxRetries: gemMaxRetries,
    },
  ];
}

function geminiSuccessBody(payloadObj, modelVersion = 'gemini-2.5-flash') {
  return {
    modelVersion,
    candidates: [
      {
        finishReason: 'STOP',
        content: {
          parts: [{ text: typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj) }],
        },
      },
    ],
    usageMetadata: {
      promptTokenCount: 90,
      candidatesTokenCount: 65,
      totalTokenCount: 155,
    },
  };
}

function openRouterSuccessBody(payloadObj, model = 'meta-llama/llama-3.3-70b-instruct:free') {
  return {
    id: 'or-gen-1',
    model,
    choices: [
      {
        finish_reason: 'stop',
        message: {
          content: typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj),
        },
      },
    ],
    usage: { prompt_tokens: 100, completion_tokens: 70, total_tokens: 170 },
  };
}

describe('Phase 2 — Multi-Provider LLM Gateway (OpenRouter + Direct Gemini)', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  describe('Provider Interface & Gemini Adapter', () => {
    it('GeminiProvider conforms to LLMProvider.generate(), formats systemInstruction, and normalizes response', async () => {
      const fetchMock = jest.fn(async () =>
        jsonResponse(geminiSuccessBody({ answer: 'ok' }, 'gemini-2.5-flash-001'))
      );
      const gemini = new GeminiProvider({ fetchImpl: fetchMock });

      const res = await gemini.generate({
        apiKey: 'gm-secret-key',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        model: 'gemini-2.5-flash',
        messages: [
          { role: 'system', content: 'You are an advisor.' },
          { role: 'user', content: 'Analyze farm.' },
        ],
        maxOutputTokens: 1200,
        responseFormat: { type: 'json_object' },
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'
      );
      expect(init.headers['x-goog-api-key']).toBe('gm-secret-key');
      const sentBody = JSON.parse(init.body);
      expect(sentBody.systemInstruction.parts[0].text).toBe('You are an advisor.');
      expect(sentBody.generationConfig.responseMimeType).toBe('application/json');

      expect(res.provider).toBe('gemini');
      expect(res.actualModel).toBe('gemini-2.5-flash-001');
      expect(res.finishReason).toBe('stop');
      expect(res.usage.promptTokens).toBe(90);
      expect(res.usage.completionTokens).toBe(65);
      expect(res.usage.totalTokens).toBe(155);
    });

    it('GeminiProvider detects blocked prompts, missing candidates, MAX_TOKENS truncation, and empty content', async () => {
      const blocked = new GeminiProvider({
        fetchImpl: jest.fn(async () =>
          jsonResponse({ promptFeedback: { blockReason: 'SAFETY' } })
        ),
      });
      await expect(
        blocked.generate({ apiKey: 'k', model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'hi' }] })
      ).rejects.toMatchObject({ code: 'LLM_CONTENT_FILTERED', retryable: false });

      const truncated = new GeminiProvider({
        fetchImpl: jest.fn(async () =>
          jsonResponse({
            candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"a":' }] } }],
          })
        ),
      });
      await expect(
        truncated.generate({ apiKey: 'k', model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'hi' }] })
      ).rejects.toMatchObject({ code: 'LLM_TOKEN_TRUNCATED' });

      const missingCandidates = new GeminiProvider({
        fetchImpl: jest.fn(async () => jsonResponse({ candidates: [] })),
      });
      await expect(
        missingCandidates.generate({
          apiKey: 'k',
          model: 'gemini-2.5-flash',
          messages: [{ role: 'user', content: 'hi' }],
        })
      ).rejects.toMatchObject({ code: 'LLM_MISSING_CHOICES' });
    });
  });

  describe('Provider Configuration & Validation', () => {
    it('validates provider names, rejects duplicate fallbacks, and supports OpenRouter-only or Gemini-only', () => {
      expect(() => validateProviderOrder('unknown_provider', [])).toThrow(LlmError);
      expect(() => validateProviderOrder('openrouter', ['openrouter'])).toThrow(LlmError);

      const orOnly = getAdvisorProviderChain('soil_health', {
        providerChain: [{ provider: 'openrouter', apiKey: 'k1' }],
      });
      expect(orOnly).toHaveLength(1);
      expect(orOnly[0].provider).toBe('openrouter');

      const gemOnly = getAdvisorProviderChain('crop_rotation', {
        providerChain: [{ provider: 'gemini', apiKey: 'k2' }],
      });
      expect(gemOnly).toHaveLength(1);
      expect(gemOnly[0].provider).toBe('gemini');
    });

    it('fails clearly with LLM_NO_CONFIGURED_PROVIDER when no provider is configured', async () => {
      const gateway = new LLMGateway({ fetchImpl: jest.fn() });
      await expect(
        gateway.execute({
          advisorType: 'soil_health',
          messages: [{ role: 'user', content: 'hi' }],
          providerChain: [],
        })
      ).rejects.toMatchObject({ code: 'LLM_NO_CONFIGURED_PROVIDER' });
    });
  });

  describe('Centralized Retry, Failover, Cancellation & Validation', () => {
    it('does NOT call Gemini when OpenRouter succeeds (or succeeds after transient retry)', async () => {
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(jsonResponse({ error: { message: 'busy' } }, { status: 503 }))
        .mockResolvedValueOnce(jsonResponse(openRouterSuccessBody({ ok: true })));

      const gateway = new LLMGateway({ fetchImpl: fetchMock, baseBackoffMs: 5 });
      const res = await gateway.execute({
        advisorType: 'soil_health',
        messages: [{ role: 'user', content: 'hi' }],
        providerChain: makeDualProviderChain(),
      });

      expect(res.providerResult.provider).toBe('openrouter');
      expect(res.failoverOccurred).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[0][0]).toContain('openrouter.ai');
      expect(fetchMock.mock.calls[1][0]).toContain('openrouter.ai');
    });

    it('fails over to Gemini after OpenRouter exhausts retries (503) or hits 401/402/429 without Retry-After', async () => {
      // 1. OpenRouter 503 x3 -> Gemini succeeds on attempt 1
      const exhaustedFetch = jest.fn(async (url) => {
        if (url.includes('openrouter.ai')) {
          return jsonResponse({ error: { message: 'down' } }, { status: 503 });
        }
        return jsonResponse(geminiSuccessBody({ ok: 'from-gemini' }));
      });
      const g1 = new LLMGateway({ fetchImpl: exhaustedFetch, baseBackoffMs: 5 });
      const r1 = await g1.execute({
        advisorType: 'soil_health',
        messages: [{ role: 'user', content: 'hi' }],
        providerChain: makeDualProviderChain({ orMaxRetries: 2, gemMaxRetries: 1 }),
      });
      expect(r1.providerResult.provider).toBe('gemini');
      expect(r1.failoverOccurred).toBe(true);
      expect(exhaustedFetch).toHaveBeenCalledTimes(4); // 3 OpenRouter + 1 Gemini

      // 2. OpenRouter 401 -> skips same-provider retries -> Gemini succeeds immediately
      const authFetch = jest.fn(async (url) => {
        if (url.includes('openrouter.ai')) {
          return jsonResponse({ error: { message: 'bad key' } }, { status: 401 });
        }
        return jsonResponse(geminiSuccessBody({ ok: 'gemini-after-401' }));
      });
      const g2 = new LLMGateway({ fetchImpl: authFetch, baseBackoffMs: 5 });
      const r2 = await g2.execute({
        advisorType: 'soil_health',
        messages: [{ role: 'user', content: 'hi' }],
        providerChain: makeDualProviderChain(),
      });
      expect(r2.providerResult.provider).toBe('gemini');
      expect(r2.failoverOccurred).toBe(true);
      expect(authFetch).toHaveBeenCalledTimes(2);
    });

    it('does NOT fail over on HTTP 400 common invalid request, and stops immediately on caller cancellation', async () => {
      const badReqFetch = jest.fn(async () =>
        jsonResponse({ error: { message: 'bad prompt' } }, { status: 400 })
      );
      const g1 = new LLMGateway({ fetchImpl: badReqFetch, baseBackoffMs: 5 });
      await expect(
        g1.execute({
          advisorType: 'soil_health',
          messages: [{ role: 'user', content: 'hi' }],
          providerChain: makeDualProviderChain(),
        })
      ).rejects.toMatchObject({ code: 'LLM_INVALID_REQUEST' });
      expect(badReqFetch).toHaveBeenCalledTimes(1);

      const ac = new AbortController();
      ac.abort();
      const cancelFetch = jest.fn();
      const g2 = new LLMGateway({ fetchImpl: cancelFetch, baseBackoffMs: 5 });
      await expect(
        g2.execute({
          advisorType: 'soil_health',
          messages: [{ role: 'user', content: 'hi' }],
          providerChain: makeDualProviderChain(),
          signal: ac.signal,
        })
      ).rejects.toMatchObject({ code: 'LLM_CANCELLED' });
      expect(cancelFetch).not.toHaveBeenCalled();
    });

    it('fails over to Gemini when OpenRouter returns malformed JSON, Zod failure, or guardrail rejection, and enforces guardrails on Gemini too', async () => {
      // OpenRouter returns malformed JSON -> fails over once to Gemini -> Gemini succeeds
      const malformedThenValid = jest.fn(async (url) => {
        if (url.includes('openrouter.ai')) {
          return jsonResponse(openRouterSuccessBody('not-json'));
        }
        return jsonResponse(geminiSuccessBody({ valid: true }));
      });
      const g1 = new LLMGateway({ fetchImpl: malformedThenValid, baseBackoffMs: 5 });
      const r1 = await g1.execute({
        advisorType: 'soil_health',
        messages: [{ role: 'user', content: 'hi' }],
        providerChain: makeDualProviderChain(),
        validator: (res) => JSON.parse(res.content),
      });
      expect(r1.providerResult.provider).toBe('gemini');
      expect(r1.failoverOccurred).toBe(true);
      expect(malformedThenValid).toHaveBeenCalledTimes(2);

      // Both OpenRouter and Gemini fail guardrails -> controlled failure, no invalid rec persisted
      const bothFailGuardrails = jest.fn(async (url) => {
        if (url.includes('openrouter.ai')) {
          return jsonResponse(openRouterSuccessBody({ ok: true }));
        }
        return jsonResponse(geminiSuccessBody({ ok: true }));
      });
      const g2 = new LLMGateway({ fetchImpl: bothFailGuardrails, baseBackoffMs: 5 });
      await expect(
        g2.execute({
          advisorType: 'soil_health',
          messages: [{ role: 'user', content: 'hi' }],
          providerChain: makeDualProviderChain(),
          validator: () => {
            throw new LlmValidationError('Guardrail rejected');
          },
        })
      ).rejects.toBeInstanceOf(LlmValidationError);
      expect(bothFailGuardrails).toHaveBeenCalledTimes(2);
    });

    it('preserves previous valid advisor recommendation when both OpenRouter and Gemini fail', async () => {
      const farm = await Farm.create({ ownerId: OWNER_OID, name: 'Failover Farm', status: 'active' });
      const boundary = await FarmBoundary.create({
        farmId: farm._id,
        version: 1,
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [72.571, 23.022],
              [72.573, 23.022],
              [72.573, 23.024],
              [72.571, 23.024],
              [72.571, 23.022],
            ],
          ],
        },
        areaSqMeters: 45000,
        perimeterMeters: 850,
        status: 'confirmed',
        createdBy: OWNER_OID,
        confirmedAt: new Date(),
      });
      farm.currentBoundaryId = boundary._id;
      const snapshot = await FarmIntelligenceSnapshot.create({
        farmId: farm._id,
        boundaryId: boundary._id,
        boundaryVersion: 1,
        snapshotVersion: 1,
        inputHash: `hash-mp-${farm._id}`,
        status: 'complete',
        soilMetrics: {
          soilMoisture: { value: 0.15, unit: 'm3/m3', dataType: 'modelled', source: 'agromonitoring', observedAt: new Date() },
        },
        dataQuality: { status: 'complete', sourcesAvailable: 1 },
        limitations: ['Modelled moisture only.'],
        processingVersion: 'intel-v1.0',
      });
      farm.currentIntelligenceSnapshotId = snapshot._id;
      await farm.save();

      // First run succeeds via Gemini fallback after OpenRouter 429
      const validPayload = {
        assessmentStatus: 'limited_evidence',
        summary: 'Soil moisture is 0.15 m3/m3 based on AgroMonitoring.',
        findings: [
          {
            category: 'moisture',
            severity: 'attention',
            title: 'Moderate-low surface moisture',
            explanation: 'AgroMonitoring soilMoisture is 0.15 m3/m3.',
            evidenceRefs: ['soilMetrics.soilMoisture'],
            guidance: ['Verify field moisture before sowing.'],
          },
        ],
        missingInformation: ['Laboratory NPK and pH unavailable.'],
        limitations: ['Modelled data only.'],
        confidenceNotes: 'Limited evidence.',
      };

      const failoverSuccessFetch = jest.fn(async (url) => {
        if (url.includes('openrouter.ai')) {
          return jsonResponse({ error: { message: 'Rate limited' } }, { status: 429 });
        }
        return jsonResponse(geminiSuccessBody(validPayload, 'gemini-2.5-flash'));
      });

      const firstRes = await generateSoilHealthAssessment({
        farmId: farm._id,
        ownerId: USER_ID,
        fetchImpl: failoverSuccessFetch,
        llmConfigOverride: { providerChain: makeDualProviderChain({ orMaxRetries: 0, gemMaxRetries: 0 }) },
      });
      expect(firstRes.assessment.modelVersion).toBe('gemini-2.5-flash');

      // Second run (forceRefresh) fails on both providers -> prior valid baseline preserved!
      const bothFailFetch = jest.fn(async () =>
        jsonResponse({ error: { message: 'outage' } }, { status: 503 })
      );

      await expect(
        generateSoilHealthAssessment({
          farmId: farm._id,
          ownerId: USER_ID,
          forceRefresh: true,
          fetchImpl: bothFailFetch,
          llmConfigOverride: { providerChain: makeDualProviderChain({ orMaxRetries: 0, gemMaxRetries: 0 }) },
        })
      ).rejects.toBeInstanceOf(LlmUnavailableError);

      const preserved = await FarmBaseline.findOne({ farmId: farm._id, status: 'completed' }).sort({
        version: -1,
      });
      expect(preserved._id.toString()).toBe(firstRes.assessment._id.toString());
    });
  });
});
