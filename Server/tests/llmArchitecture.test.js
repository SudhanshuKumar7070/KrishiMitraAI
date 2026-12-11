import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../src/app.js';
import env from '../src/config/env.js';
import logger from '../src/utils/logger.js';
import { Farm } from '../src/modules/farms/farm.model.js';
import { FarmBoundary } from '../src/modules/boundaries/farmBoundary.model.js';
import { FarmIntelligenceSnapshot } from '../src/modules/intelligence/farmIntelligenceSnapshot.model.js';
import { FarmBaseline } from '../src/modules/baselines/farmBaseline.model.js';
import { FarmCropCycle } from '../src/modules/crop-cycles/farmCropCycle.model.js';
import { AdvisorRun } from '../src/modules/advisors/advisorRun.model.js';
import { AdvisorRecommendation } from '../src/modules/advisors/advisorRecommendation.model.js';
import { OpenRouterProvider } from '../src/modules/llm/providers/openRouter.provider.js';
import { LLMGateway } from '../src/modules/llm/gateway/llmGateway.js';
import { getAdvisorLlmConfig } from '../src/modules/llm/llmConfig.js';
import { invokeAdvisorLlm } from '../src/modules/llm/llmClient.js';
import {
  LlmRateLimitError,
  LlmQuotaExhaustedError,
  LlmUnavailableError,
  LlmTimeoutError,
  LlmMalformedOutputError,
  LlmValidationError,
} from '../src/modules/llm/llmErrors.js';
import { generateSoilHealthAssessment } from '../src/modules/advisors/soilHealth.service.js';
import { generateCompanionPlantingRecommendations } from '../src/modules/advisors/companionPlanting.service.js';
import { generateCropRotationRecommendations } from '../src/modules/advisors/cropRotation.service.js';
import { generateSoilRestorationRecommendations } from '../src/modules/advisors/soilRestoration.service.js';

const USER_ID = '111111111111111111111111';
const OWNER_OID = new mongoose.Types.ObjectId(USER_ID);

const SAMPLE_GEOMETRY = {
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
};

function makeOpenRouterFetchMock(payload, { status = 200, model = 'meta-llama/llama-3.3-70b-instruct:free' } = {}) {
  return jest.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () =>
      status >= 200 && status < 300
        ? {
            id: 'gen-test-123',
            model,
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: typeof payload === 'string' ? payload : JSON.stringify(payload),
                },
              },
            ],
            usage: {
              prompt_tokens: 120,
              completion_tokens: 80,
              total_tokens: 200,
            },
          }
        : payload,
  }));
}

async function setupFarmWithIntelligenceAndSoil() {
  const farm = await Farm.create({
    ownerId: OWNER_OID,
    name: 'LLM Test Farm',
    status: 'active',
  });
  const boundary = await FarmBoundary.create({
    farmId: farm._id,
    version: 1,
    geometry: SAMPLE_GEOMETRY,
    areaSqMeters: 45000,
    perimeterMeters: 850,
    status: 'confirmed',
    createdBy: OWNER_OID,
    confirmedAt: new Date(),
  });
  farm.currentBoundaryId = boundary._id;
  farm.currentBoundaryVersion = 1;
  await farm.save();

  const snapshot = await FarmIntelligenceSnapshot.create({
    farmId: farm._id,
    boundaryId: boundary._id,
    boundaryVersion: 1,
    snapshotVersion: 1,
    inputHash: `hash-llm-${farm._id}`,
    status: 'complete',
    soilMetrics: {
      soilMoisture: {
        value: 0.12,
        unit: 'm3/m3',
        dataType: 'modelled',
        source: 'agromonitoring',
        observedAt: new Date(),
      },
      surfaceTemperature: {
        value: 306.15,
        unit: 'K',
        dataType: 'modelled',
        source: 'agromonitoring',
        observedAt: new Date(),
      },
    },
    vegetationMetrics: {
      ndvi: {
        mean: 0.21,
        unit: 'index',
        dataType: 'derived',
        source: 'sentinel-2',
        spatialResolution: '10m',
        observedAt: new Date(),
      },
      bsi: {
        mean: 0.18,
        unit: 'index',
        dataType: 'derived',
        source: 'sentinel-2',
        spatialResolution: '20m',
        observedAt: new Date(),
      },
    },
    terrainMetrics: {
      slope: {
        mean: 6.5,
        unit: 'degrees',
        dataType: 'derived',
        source: 'copernicus-dem',
        observedAt: new Date(),
      },
    },
    dataQuality: { status: 'complete', sourcesAvailable: 3 },
    limitations: ['Provider-modelled soil metrics do not replace laboratory testing.'],
    processingVersion: 'intel-v1.0',
  });

  farm.currentIntelligenceSnapshotId = snapshot._id;
  await farm.save();

  const soilRes = await generateSoilHealthAssessment({
    farmId: farm._id,
    ownerId: USER_ID,
  });

  return { farm, boundary, snapshot, soilBaseline: soilRes.assessment };
}

describe('Dedicated OpenRouter LLM Architecture', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  describe('Shared OpenRouter Provider & Error Handling', () => {
    it('sends POST /chat/completions with server API key, records actualModel, and never logs secrets', async () => {
      const logSpy = jest.spyOn(logger, 'info').mockImplementation(() => {});
      const fetchMock = makeOpenRouterFetchMock(
        { answer: 'ok' },
        { model: 'google/gemma-3-27b-it:free' }
      );

      const provider = new OpenRouterProvider({ fetchImpl: fetchMock });

      const res = await provider.generate({
        apiKey: 'sk-or-secret-never-log-me',
        baseUrl: 'https://openrouter.ai/api/v1',
        timeoutMs: 5000,
        model: 'openrouter/free',
        messages: [
          { role: 'system', content: 'System prompt' },
          { role: 'user', content: 'User prompt' },
        ],
        maxOutputTokens: 500,
        responseFormat: { type: 'json_object' },
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
      expect(init.method).toBe('POST');
      expect(init.headers.Authorization).toBe('Bearer sk-or-secret-never-log-me');
      expect(res.actualModel).toBe('google/gemma-3-27b-it:free');
      expect(res.usage.inputTokens).toBe(120);
      expect(res.usage.outputTokens).toBe(80);

      for (const call of logSpy.mock.calls) {
        expect(JSON.stringify(call)).not.toContain('sk-or-secret-never-log-me');
      }
    });

    it('falls back cleanly when response_format is unsupported by a free model', async () => {
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 400,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            error: { message: 'response_format is not supported by this model' },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            model: 'openrouter/free-fallback',
            choices: [{ message: { content: '{"ok":true}' } }],
            usage: { total_tokens: 42 },
          }),
        });

      const gateway = new LLMGateway({ fetchImpl: fetchMock });

      const { providerResult: res } = await gateway.execute({
        advisorType: 'soil_health',
        messages: [
          { role: 'system', content: 'sys' },
          { role: 'user', content: 'usr' },
        ],
        providerChain: [
          {
            provider: 'openrouter',
            enabled: true,
            apiKey: 'sk-or-test',
            baseUrl: 'https://openrouter.ai/api/v1',
            model: 'openrouter/free',
            temperature: 0.2,
            maxTokens: 2500,
            timeoutMs: 5000,
            maxRetries: 0,
          },
        ],
        responseFormat: { type: 'json_object' },
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      const secondBody = JSON.parse(fetchMock.mock.calls[1][1].body);
      expect(secondBody.response_format).toBeUndefined();
      expect(res.actualModel).toBe('openrouter/free-fallback');
    });

    it('normalizes HTTP 429 rate limits and daily quota exhaustion without aggressive retries', async () => {
      const rateLimitFetch = makeOpenRouterFetchMock(
        { error: { message: 'Too many requests' } },
        { status: 429 }
      );
      const provider1 = new OpenRouterProvider({ fetchImpl: rateLimitFetch });

      await expect(
        provider1.generate({
          apiKey: 'sk-or-test',
          baseUrl: 'https://openrouter.ai/api/v1',
          model: 'openrouter/free',
          messages: [{ role: 'user', content: 'u' }],
        })
      ).rejects.toBeInstanceOf(LlmRateLimitError);
      expect(rateLimitFetch).toHaveBeenCalledTimes(1);

      const quotaFetch = makeOpenRouterFetchMock(
        { error: { message: 'Daily free quota exceeded' } },
        { status: 429 }
      );
      const provider2 = new OpenRouterProvider({ fetchImpl: quotaFetch });

      await expect(
        provider2.generate({
          apiKey: 'sk-or-test',
          baseUrl: 'https://openrouter.ai/api/v1',
          model: 'openrouter/free',
          messages: [{ role: 'user', content: 'u' }],
        })
      ).rejects.toBeInstanceOf(LlmQuotaExhaustedError);
      expect(quotaFetch).toHaveBeenCalledTimes(1);
    });

    it('normalizes provider timeouts to LlmTimeoutError and malformed JSON to LlmMalformedOutputError', async () => {
      const abortFetch = jest.fn(async () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      });

      const providerTimeout = new OpenRouterProvider({ fetchImpl: abortFetch });

      await expect(
        providerTimeout.generate({
          apiKey: 'sk-or-test',
          baseUrl: 'https://openrouter.ai/api/v1',
          model: 'openrouter/free',
          messages: [{ role: 'user', content: 'u' }],
        })
      ).rejects.toBeInstanceOf(LlmTimeoutError);

      const malformedFetch = makeOpenRouterFetchMock('Not valid JSON at all!');
      await expect(
        invokeAdvisorLlm({
          advisorType: 'soil_health',
          farmId: 'farm-1',
          systemPrompt: 'sys',
          userContextPayload: { promptText: 'usr' },
          promptVersion: 'v1',
          schemaVersion: 'v1',
          outputSchema: { parse: (v) => v },
          fetchImpl: malformedFetch,
          configOverride: {
            enabled: true,
            apiKey: 'sk-or-test',
            baseUrl: 'https://openrouter.ai/api/v1',
            model: 'openrouter/free',
            timeoutMs: 5000,
            maxOutputTokens: 500,
            maxRetries: 0,
          },
        })
      ).rejects.toBeInstanceOf(LlmMalformedOutputError);
      expect(malformedFetch).toHaveBeenCalledTimes(1);
    });

    it('distinguishes 401 invalid credentials, 402 insufficient credits, and 403 account/model restrictions without retrying', async () => {
      for (const [status, expectedCode] of [
        [401, 'LLM_AUTH_ERROR'],
        [402, 'LLM_INSUFFICIENT_CREDITS'],
        [403, 'LLM_ACCESS_DENIED'],
      ]) {
        const fetchMock = makeOpenRouterFetchMock({ error: { message: 'denied' } }, { status });
        const provider = new OpenRouterProvider({ fetchImpl: fetchMock });
        await expect(
          provider.generate({
            apiKey: 'sk-or-test',
            baseUrl: 'https://openrouter.ai/api/v1',
            model: 'openrouter/free',
            messages: [{ role: 'user', content: 'u' }],
          })
        ).rejects.toMatchObject({
          code: expectedCode,
          retryable: false,
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);
      }
    });

    it('resolves all four advisor configurations with fallback to defaultModel and per-advisor overrides', () => {
      const originalModels = { ...env.llm.models };
      const originalDefault = env.llm.defaultModel;
      try {
        env.llm.defaultModel = 'openrouter/free';
        env.llm.models = {
          soil_health: '',
          companion_planting: 'google/gemma-3-27b-it:free',
          crop_rotation: '',
          soil_restoration: 'qwen/qwen-2.5-72b-instruct:free',
        };

        expect(getAdvisorLlmConfig('soil_health').model).toBe('openrouter/free');
        expect(getAdvisorLlmConfig('companion_planting').model).toBe('google/gemma-3-27b-it:free');
        expect(getAdvisorLlmConfig('crop_rotation').model).toBe('openrouter/free');
        expect(getAdvisorLlmConfig('soil_restoration').model).toBe('qwen/qwen-2.5-72b-instruct:free');
      } finally {
        env.llm.models = originalModels;
        env.llm.defaultModel = originalDefault;
      }
    });
  });

  describe('Internal-Only LLM Endpoints (/internal/llm/*)', () => {
    it('rejects requests without or with invalid x-internal-llm-key and validates payloads when authorized', async () => {
      const originalSecret = env.llm.internalSecret;
      env.llm.internalSecret = 'test-internal-secret-123';

      try {
        const missingHeader = await request(app)
          .post('/internal/llm/soil-health')
          .send({ farmId: 'f1', snapshot: {} });
        expect(missingHeader.status).toBe(403);

        const wrongHeader = await request(app)
          .post('/internal/llm/companion-planting')
          .set('x-internal-llm-key', 'wrong-secret')
          .send({ farmId: 'f1', primaryCrop: 'Tomato' });
        expect(wrongHeader.status).toBe(403);

        // Authorized request with invalid body triggers Zod 400 (proves route is mounted & auth passed)
        const invalidBody1 = await request(app)
          .post('/internal/llm/soil-health')
          .set('x-internal-llm-key', 'test-internal-secret-123')
          .send({});
        expect(invalidBody1.status).toBe(400);

        const invalidBody2 = await request(app)
          .post('/internal/llm/companion-planting')
          .set('x-internal-llm-key', 'test-internal-secret-123')
          .send({});
        expect(invalidBody2.status).toBe(400);

        const invalidBody3 = await request(app)
          .post('/internal/llm/crop-rotation')
          .set('x-internal-llm-key', 'test-internal-secret-123')
          .send({});
        expect(invalidBody3.status).toBe(400);

        const invalidBody4 = await request(app)
          .post('/internal/llm/soil-restoration')
          .set('x-internal-llm-key', 'test-internal-secret-123')
          .send({});
        expect(invalidBody4.status).toBe(400);
      } finally {
        env.llm.internalSecret = originalSecret;
      }
    });
  });

  describe('All Four Advisors with OpenRouter LLM + Guardrails + Failure Preservation', () => {
    it('Soil Health Advisor invokes OpenRouter LLM, records actualModel, rejects unsupported NPK claims, and preserves prior valid baseline on failure', async () => {
      const { farm } = await setupFarmWithIntelligenceAndSoil();
      const validFetch = makeOpenRouterFetchMock(
        {
          assessmentStatus: 'indicators_requiring_attention',
          summary: 'Surface moisture is low (0.12 m3/m3) and bare soil index is elevated (0.18).',
          findings: [
            {
              category: 'moisture',
              severity: 'attention',
              title: 'Low modelled surface soil moisture',
              explanation: 'AgroMonitoring soilMoisture is 0.12 m3/m3 alongside surfaceTemperature 306.15 K.',
              evidenceRefs: ['soilMetrics.soilMoisture'],
              guidance: ['Consider organic mulching to reduce surface evaporation and verify moisture on-site.'],
            },
          ],
          missingInformation: ['Laboratory NPK, soil pH, and organic carbon measurements are unavailable.'],
          limitations: ['Provider-modelled moisture is not a direct in-situ sensor reading.'],
          confidenceNotes: 'Moderate evidence based on Sentinel-2 and AgroMonitoring observations.',
        },
        { model: 'qwen/qwen-2.5-72b-instruct:free' }
      );

      const llmRes = await generateSoilHealthAssessment({
        farmId: farm._id,
        ownerId: USER_ID,
        forceRefresh: true,
        fetchImpl: validFetch,
        llmConfigOverride: {
          enabled: true,
          apiKey: 'sk-or-test',
          baseUrl: 'https://openrouter.ai/api/v1',
          model: 'openrouter/free',
          timeoutMs: 5000,
          maxOutputTokens: 1500,
          maxRetries: 0,
        },
      });

      expect(llmRes.cached).toBe(false);
      expect(llmRes.assessment.modelVersion).toBe('qwen/qwen-2.5-72b-instruct:free');

      // Unsupported NPK claim must be rejected by guardrails and mark AdvisorRun FAILED without overwriting valid baseline
      const badFetch = makeOpenRouterFetchMock({
        assessmentStatus: 'indicators_requiring_attention',
        summary: 'Nitrogen is deficient across the field based on NDVI.',
        findings: [
          {
            category: 'vegetation_cover',
            severity: 'warning',
            title: 'Nitrogen deficiency',
            explanation: 'NDVI proves nitrogen deficiency in the soil.',
            evidenceRefs: ['vegetationMetrics.ndvi'],
            guidance: ['Apply urea immediately.'],
          },
        ],
        missingInformation: ['None'],
        limitations: ['None'],
        confidenceNotes: 'Moderate evidence.',
      });

      await expect(
        generateSoilHealthAssessment({
          farmId: farm._id,
          ownerId: USER_ID,
          forceRefresh: true,
          fetchImpl: badFetch,
          llmConfigOverride: {
            enabled: true,
            apiKey: 'sk-or-test',
            baseUrl: 'https://openrouter.ai/api/v1',
            model: 'openrouter/free',
            timeoutMs: 5000,
            maxOutputTokens: 1500,
            maxRetries: 0,
          },
        })
      ).rejects.toBeInstanceOf(LlmValidationError);

      const failedRun = await AdvisorRun.findOne({ farmId: farm._id, advisorType: 'soil_health', status: 'FAILED' });
      expect(failedRun).toBeTruthy();
      const preservedBaseline = await FarmBaseline.findOne({ farmId: farm._id, status: 'completed' }).sort({ version: -1 });
      expect(preservedBaseline.modelVersion).toBe('qwen/qwen-2.5-72b-instruct:free');
    });

    it('Companion Planting Advisor invokes OpenRouter LLM, records actualModel, and rejects unknown companion crops', async () => {
      const { farm } = await setupFarmWithIntelligenceAndSoil();
      const validFetch = makeOpenRouterFetchMock(
        {
          primaryCrop: 'Maize',
          overallStatus: 'recommendations_available',
          evidenceQuality: 'moderate',
          summary: 'Cowpea is a compatible companion crop for Maize under current farm conditions.',
          recommendations: [
            {
              companionCrop: 'Cowpea',
              compatibilityStatus: 'compatible',
              benefits: ['Cowpea fixes atmospheric nitrogen via root nodules, supporting intercropped cereal systems.'],
              potentialRisks: ['Excessive shading by dense maize stands can reduce cowpea pod yield if row spacing is too narrow.'],
              plantingConsiderations: ['Maintain alternating strips or wide-row spacing to preserve light penetration for cowpea.'],
              reasoning: 'Curated extension evidence supports Maize-Cowpea compatibility; low soilMoisture (0.12 m3/m3) warrants mulching.',
              evidenceReferences: ['FAO Intercropping Systems Technical Manual (Cereal-Legume Associations)'],
            },
          ],
          limitations: ['Extension compatibility does not replace site-specific irrigation planning.'],
        },
        { model: 'mistralai/mistral-small-3.1-24b-instruct:free' }
      );

      const res = await generateCompanionPlantingRecommendations({
        farmId: farm._id,
        ownerId: USER_ID,
        cropName: 'Maize',
        fetchImpl: validFetch,
        llmConfigOverride: {
          enabled: true,
          apiKey: 'sk-or-test',
          baseUrl: 'https://openrouter.ai/api/v1',
          model: 'openrouter/free',
          timeoutMs: 5000,
          maxOutputTokens: 1500,
          maxRetries: 0,
        },
      });

      expect(res.recommendation.modelVersion).toBe('mistralai/mistral-small-3.1-24b-instruct:free');
      expect(res.recommendation.result.recommendations[0].explanationSource).toBe('ai_assisted_validated');

      const hallucinatedFetch = makeOpenRouterFetchMock({
        primaryCrop: 'Tomato',
        overallStatus: 'recommendations_available',
        evidenceQuality: 'moderate',
        summary: 'Invented Dragonfruit companion recommendation.',
        recommendations: [
          {
            companionCrop: 'Dragonfruit',
            compatibilityStatus: 'compatible',
            benefits: ['Magic benefit'],
            potentialRisks: [],
            plantingConsiderations: ['Plant anywhere'],
            reasoning: 'Hallucinated crop not in KB.',
            evidenceReferences: ['Fake Source'],
          },
        ],
        limitations: ['None'],
      });

      await expect(
        generateCompanionPlantingRecommendations({
          farmId: farm._id,
          ownerId: USER_ID,
          cropName: 'Maize',
          forceRefresh: true,
          fetchImpl: hallucinatedFetch,
          llmConfigOverride: {
            enabled: true,
            apiKey: 'sk-or-test',
            baseUrl: 'https://openrouter.ai/api/v1',
            model: 'openrouter/free',
            timeoutMs: 5000,
            maxOutputTokens: 1500,
            maxRetries: 0,
          },
        })
      ).rejects.toBeInstanceOf(LlmValidationError);

      // Prior valid recommendation remains intact
      const latestValid = await AdvisorRecommendation.findOne({
        farmId: farm._id,
        advisorType: 'companion_planting',
        validityStatus: 'valid',
      });
      expect(latestValid.modelVersion).toBe('mistralai/mistral-small-3.1-24b-instruct:free');
    });

    it('Crop Rotation Advisor invokes OpenRouter LLM, records actualModel, and rejects not_recommended crops', async () => {
      const { farm, boundary } = await setupFarmWithIntelligenceAndSoil();
      await FarmCropCycle.create({
        farmId: farm._id,
        boundaryId: boundary._id,
        cropName: 'Rice',
        cropFamily: 'Poaceae',
        plantingDate: new Date('2025-06-15'),
        expectedHarvestDate: new Date('2025-10-15'),
        season: 'Kharif',
        status: 'harvested',
        recordedBy: OWNER_OID,
      });

      const validFetch = makeOpenRouterFetchMock(
        {
          currentCrop: 'Rice',
          previousCrops: ['Rice'],
          overallStatus: 'recommendations_available',
          evidenceQuality: 'moderate',
          summary: 'Chickpea is recommended after Rice to diversify away from Poaceae.',
          recommendations: [
            {
              recommendedNextCrop: 'Chickpea',
              recommendedCropFamily: 'Fabaceae',
              compatibilityStatus: 'recommended',
              reasoning: 'Rotating from Poaceae (Rice) to Fabaceae (Chickpea) supports crop-family diversification in Rabi.',
              benefits: ['Breaks cereal monoculture cycle'],
              risks: ['Requires well-drained seedbed after paddy harvest'],
              soilConsiderations: ['Surface moisture is 0.12 m3/m3; check residual moisture at sowing.'],
              seasonalConsiderations: ['Suitable for Rabi season'],
              waterConsiderations: ['Moderate water requirement'],
              plantingConsiderations: ['Follow recommended Rabi sowing spacing'],
              evidenceReferences: ['ICAR Rice-Fallow Pulse Intensification Guidelines'],
            },
          ],
          limitations: ['Confirm local sowing window with Krishi Vigyan Kendra.'],
        },
        { model: 'meta-llama/llama-3.3-70b-instruct:free' }
      );

      const res = await generateCropRotationRecommendations({
        farmId: farm._id,
        ownerId: USER_ID,
        season: 'Rabi',
        fetchImpl: validFetch,
        llmConfigOverride: {
          enabled: true,
          apiKey: 'sk-or-test',
          baseUrl: 'https://openrouter.ai/api/v1',
          model: 'openrouter/free',
          timeoutMs: 5000,
          maxOutputTokens: 1500,
          maxRetries: 0,
        },
      });

      expect(res.recommendation.modelVersion).toBe('meta-llama/llama-3.3-70b-instruct:free');
      expect(res.recommendation.result.recommendations[0].explanationSource).toBe('ai_assisted_validated');

      // Guardrail must reject a crop not in KB / not_recommended
      const badFetch = makeOpenRouterFetchMock({
        currentCrop: 'Rice',
        previousCrops: ['Rice'],
        overallStatus: 'recommendations_available',
        evidenceQuality: 'moderate',
        summary: 'Grow Wheat continuously.',
        recommendations: [
          {
            recommendedNextCrop: 'Pineapple',
            recommendedCropFamily: 'Bromeliaceae',
            compatibilityStatus: 'recommended',
            reasoning: 'Unsupported crop.',
            benefits: ['None'],
            risks: [],
            soilConsiderations: [],
            seasonalConsiderations: [],
            waterConsiderations: [],
            plantingConsiderations: ['Plant'],
            evidenceReferences: ['Fake Ref'],
          },
        ],
        limitations: ['None'],
      });

      await expect(
        generateCropRotationRecommendations({
          farmId: farm._id,
          ownerId: USER_ID,
          season: 'Rabi',
          forceRefresh: true,
          fetchImpl: badFetch,
          llmConfigOverride: {
            enabled: true,
            apiKey: 'sk-or-test',
            baseUrl: 'https://openrouter.ai/api/v1',
            model: 'openrouter/free',
            timeoutMs: 5000,
            maxOutputTokens: 1500,
            maxRetries: 0,
          },
        })
      ).rejects.toBeInstanceOf(LlmValidationError);
    });

    it('Soil Restoration Advisor works via API, invokes OpenRouter LLM, enforces guardrails, and preserves valid history on failure', async () => {
      const { farm } = await setupFarmWithIntelligenceAndSoil();

      // 1. Deterministic API flow (when OPENROUTER_API_KEY is not set)
      const apiRes = await request(app)
        .post(`/api/farms/${farm._id}/soil-restoration/recommendations`)
        .set('x-user-id', USER_ID)
        .send({ focusArea: 'surface_moisture' });
      expect(apiRes.status).toBe(201);
      expect(apiRes.body.data.advisorType).toBe('soil_restoration');
      expect(apiRes.body.data.result.recommendations.length).toBeGreaterThan(0);

      // Cache hit
      const cachedApiRes = await request(app)
        .post(`/api/farms/${farm._id}/soil-restoration/recommendations`)
        .set('x-user-id', USER_ID)
        .send({ focusArea: 'surface_moisture' });
      expect(cachedApiRes.status).toBe(200);
      expect(cachedApiRes.body.cached).toBe(true);

      // 2. LLM invocation path
      const validFetch = makeOpenRouterFetchMock(
        {
          overallStatus: 'restoration_recommended',
          evidenceQuality: 'moderate',
          summary: 'Low surface moisture (0.12 m3/m3) and elevated BSI (0.18) support organic mulching.',
          identifiedDrivers: ['high_bare_soil_exposure', 'low_surface_moisture'],
          recommendations: [
            {
              practiceId: 'organic-mulching',
              practiceName: 'Crop Residue Retention and Organic Mulching',
              applicabilityStatus: 'recommended',
              reasoning: 'Surface temperature is 306.15 K and soilMoisture is 0.12 m3/m3; residue mulching reduces evaporation.',
              expectedBenefits: ['Reduces soil surface evaporation and moderates daytime surface temperature extremes'],
              limitationsAndRisks: ['Availability of non-diseased crop residue may be limited'],
              prerequisites: ['Use disease-free crop residues or composted organic mulch'],
              evidenceReferences: ["FAO (2015) Status of the World's Soil Resources"],
            },
          ],
          limitations: ['Remote sensing metrics do not replace on-site physical inspection.'],
        },
        { model: 'google/gemma-3-27b-it:free' }
      );

      const llmRes = await generateSoilRestorationRecommendations({
        farmId: farm._id,
        ownerId: USER_ID,
        focusArea: 'surface_moisture',
        forceRefresh: true,
        fetchImpl: validFetch,
        llmConfigOverride: {
          enabled: true,
          apiKey: 'sk-or-test',
          baseUrl: 'https://openrouter.ai/api/v1',
          model: 'openrouter/free',
          timeoutMs: 5000,
          maxOutputTokens: 1500,
          maxRetries: 0,
        },
      });

      expect(llmRes.recommendation.modelVersion).toBe('google/gemma-3-27b-it:free');
      expect(llmRes.recommendation.version).toBe(2);

      // GET /latest & history endpoints
      const latestRes = await request(app)
        .get(`/api/farms/${farm._id}/soil-restoration/recommendations/latest`)
        .set('x-user-id', USER_ID);
      expect(latestRes.status).toBe(200);
      expect(latestRes.body.data.isCurrent).toBe(true);
      expect(latestRes.body.data.recommendation.version).toBe(2);

      const historyRes = await request(app)
        .get(`/api/farms/${farm._id}/soil-restoration/recommendations`)
        .set('x-user-id', USER_ID);
      expect(historyRes.status).toBe(200);
      expect(historyRes.body.data.length).toBe(2);

      // Guardrail rejection preserves v2 valid recommendation
      const badFetch = makeOpenRouterFetchMock({
        overallStatus: 'restoration_recommended',
        evidenceQuality: 'moderate',
        summary: 'Soil pH is 4.2 and requires lime.',
        identifiedDrivers: ['acidic_soil'],
        recommendations: [
          {
            practiceId: 'unknown-practice',
            practiceName: 'Unknown Practice',
            applicabilityStatus: 'recommended',
            reasoning: 'Soil pH is 4.2.',
            expectedBenefits: ['Fixes pH'],
            limitationsAndRisks: ['None'],
            prerequisites: [],
            evidenceReferences: ['Fake'],
          },
        ],
        limitations: ['None'],
      });

      await expect(
        generateSoilRestorationRecommendations({
          farmId: farm._id,
          ownerId: USER_ID,
          focusArea: 'surface_moisture',
          forceRefresh: true,
          fetchImpl: badFetch,
          llmConfigOverride: {
            enabled: true,
            apiKey: 'sk-or-test',
            baseUrl: 'https://openrouter.ai/api/v1',
            model: 'openrouter/free',
            timeoutMs: 5000,
            maxOutputTokens: 1500,
            maxRetries: 0,
          },
        })
      ).rejects.toBeInstanceOf(LlmValidationError);

      const stillValid = await AdvisorRecommendation.findOne({
        farmId: farm._id,
        advisorType: 'soil_restoration',
        validityStatus: 'valid',
      });
      expect(stillValid.version).toBe(2);
    });
    it('allows data_gap findings referencing unavailable ndvi and rejects non-gap findings citing null metrics', async () => {
      const { farm, snapshot } = await setupFarmWithIntelligenceAndSoil();
      await FarmIntelligenceSnapshot.findByIdAndUpdate(snapshot._id, {
        $set: {
          status: 'partial',
          'vegetationMetrics.ndvi': { value: null, unit: 'index', dataType: 'derived', source: 'sentinel-2' },
        },
      });

      const validGapFetch = makeOpenRouterFetchMock({
        assessmentStatus: 'limited_evidence',
        summary: 'Surface moisture is available, but NDVI vegetation imagery is unavailable.',
        findings: [
          {
            category: 'moisture',
            severity: 'info',
            title: 'Surface soil moisture observed',
            explanation: 'Provider-modelled surface moisture is 0.12 m3/m3.',
            evidenceRefs: ['soilMoisture'],
            guidance: ['Monitor surface moisture trends across the season.'],
          },
          {
            category: 'data_gap',
            severity: 'attention',
            title: 'Sentinel-2 NDVI unavailable',
            explanation: 'NDVI is missing for this boundary.',
            evidenceRefs: ['ndvi', 'data_gap'],
            guidance: ['Re-run Sentinel-2 collection when cloud-free imagery is available.'],
          },
        ],
        missingInformation: ['NDVI', 'Laboratory NPK and soil pH'],
        limitations: ['AgroMonitoring soil moisture is provider-modelled.'],
        confidenceNotes: 'Partial snapshot with modelled moisture only.',
      });

      const result = await generateSoilHealthAssessment({
        farmId: farm._id,
        ownerId: USER_ID,
        forceRefresh: true,
        fetchImpl: validGapFetch,
        llmConfigOverride: {
          enabled: true,
          apiKey: 'sk-or-test',
          baseUrl: 'https://openrouter.ai/api/v1',
          model: 'openrouter/free',
          timeoutMs: 5000,
          maxOutputTokens: 1500,
          maxRetries: 0,
        },
      });
      expect(result.assessment.status).toBe('completed');
      expect(result.assessment.findings.some((f) => f.category === 'data_gap')).toBe(true);

      const badNonGapFetch = makeOpenRouterFetchMock({
        assessmentStatus: 'limited_evidence',
        summary: 'NDVI is unavailable.',
        findings: [
          {
            category: 'vegetation_cover',
            severity: 'attention',
            title: 'Vegetation cover check',
            explanation: 'NDVI could not be computed.',
            evidenceRefs: ['ndvi'],
            guidance: ['Collect Sentinel-2 data.'],
          },
        ],
        missingInformation: ['NDVI'],
        limitations: ['Partial snapshot.'],
        confidenceNotes: 'Limited.',
      });

      await expect(
        generateSoilHealthAssessment({
          farmId: farm._id,
          ownerId: USER_ID,
          forceRefresh: true,
          fetchImpl: badNonGapFetch,
          llmConfigOverride: {
            enabled: true,
            apiKey: 'sk-or-test',
            baseUrl: 'https://openrouter.ai/api/v1',
            model: 'openrouter/free',
            timeoutMs: 5000,
            maxOutputTokens: 1500,
            maxRetries: 0,
          },
        })
      ).rejects.toBeInstanceOf(LlmValidationError);
    });
  });

  const liveIt =
    process.env.OPENROUTER_LIVE_TEST === 'true' && process.env.OPENROUTER_API_KEY
      ? it
      : it.skip;

  liveIt('executes a live OpenRouter free-tier Soil Health call when OPENROUTER_LIVE_TEST=true', async () => {
    const { farm } = await setupFarmWithIntelligenceAndSoil();
    const res = await generateSoilHealthAssessment({
      farmId: farm._id,
      ownerId: USER_ID,
      forceRefresh: true,
    });
    expect(res.assessment.modelVersion).toBeTruthy();
  });
});
