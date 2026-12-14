import env from '../../config/env.js';
import { LlmError } from './llmErrors.js';

const SUPPORTED_PROVIDERS = new Set(['openrouter', 'gemini']);

export function validateLlmExecutionConfig(config) {
  if (!Number.isInteger(config.maxTokens) || config.maxTokens <= 0) {
    throw new LlmError(
      400,
      `Invalid maxTokens configuration: ${config.maxTokens}`,
      'LLM_INVALID_CONFIG',
      { retryable: false }
    );
  }

  if (!Number.isFinite(config.timeoutMs) || config.timeoutMs <= 0) {
    throw new LlmError(
      400,
      `Invalid timeoutMs configuration: ${config.timeoutMs}`,
      'LLM_INVALID_CONFIG',
      { retryable: false }
    );
  }

  if (!Number.isInteger(config.maxRetries) || config.maxRetries < 0) {
    throw new LlmError(
      400,
      `Invalid maxRetries configuration: ${config.maxRetries}`,
      'LLM_INVALID_CONFIG',
      { retryable: false }
    );
  }

  return config;
}

export function validateProviderOrder(primaryProvider, fallbackProviders = []) {
  if (!SUPPORTED_PROVIDERS.has(primaryProvider)) {
    throw new LlmError(
      400,
      `Unsupported LLM_PRIMARY_PROVIDER: ${primaryProvider}`,
      'LLM_INVALID_CONFIG',
      { retryable: false }
    );
  }

  const seen = new Set([primaryProvider]);
  for (const fb of fallbackProviders) {
    if (!SUPPORTED_PROVIDERS.has(fb)) {
      throw new LlmError(
        400,
        `Unsupported LLM fallback provider: ${fb}`,
        'LLM_INVALID_CONFIG',
        { retryable: false }
      );
    }
    if (seen.has(fb)) {
      throw new LlmError(
        400,
        `Duplicate provider in LLM fallback chain: ${fb}`,
        'LLM_INVALID_CONFIG',
        { retryable: false }
      );
    }
    seen.add(fb);
  }

  return [primaryProvider, ...fallbackProviders];
}

function buildSingleProviderConfig(providerName, advisorType) {
  if (providerName === 'openrouter') {
    const modelMap = {
      soil_health: env.llm.models.soil_health || env.llm.defaultModel,
      companion_planting: env.llm.models.companion_planting || env.llm.defaultModel,
      crop_rotation: env.llm.models.crop_rotation || env.llm.defaultModel,
      soil_restoration: env.llm.models.soil_restoration || env.llm.defaultModel,
      general_farm_advisor: env.llm.models.general_farm_advisor || env.llm.defaultModel,
    };
    const model = modelMap[advisorType];
    if (!model) {
      throw new Error(`Unsupported advisorType for LLM config: ${advisorType}`);
    }
    return validateLlmExecutionConfig({
      provider: 'openrouter',
      enabled: env.llm.enabled,
      apiKey: env.llm.apiKey,
      baseUrl: env.llm.baseUrl.replace(/\/+$/, ''),
      model,
      temperature: 0.2,
      maxTokens: env.llm.maxOutputTokens,
      timeoutMs: env.llm.timeoutMs,
      maxRetries: env.llm.maxRetries,
    });
  }

  if (providerName === 'gemini') {
    const g = env.llm.gemini || {};
    const gModels = g.models || {};
    const defaultModel = g.defaultModel || 'gemini-3.5-flash-lite';
    const modelMap = {
      soil_health: gModels.soil_health || defaultModel,
      companion_planting: gModels.companion_planting || defaultModel,
      crop_rotation: gModels.crop_rotation || defaultModel,
      soil_restoration: gModels.soil_restoration || defaultModel,
      general_farm_advisor: gModels.general_farm_advisor || defaultModel,
    };
    const model = modelMap[advisorType];
    if (!model) {
      throw new Error(`Unsupported advisorType for LLM config: ${advisorType}`);
    }
    return validateLlmExecutionConfig({
      provider: 'gemini',
      enabled: g.enabled !== false,
      apiKey: g.apiKey || '',
      baseUrl: (g.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, ''),
      model,
      temperature: 0.2,
      maxTokens: g.maxOutputTokens ?? 2500,
      timeoutMs: g.timeoutMs ?? 20000,
      maxRetries: g.maxRetries ?? 1,
    });
  }

  throw new LlmError(400, `Unsupported LLM provider: ${providerName}`, 'LLM_INVALID_CONFIG', {
    retryable: false,
  });
}

export function getAdvisorLlmConfig(advisorType) {
  return buildSingleProviderConfig('openrouter', advisorType);
}

/**
 * Resolves the ordered, validated provider chain for an advisor.
 * Skips optional providers that are disabled or lack an API key, while validating
 * all configured settings.
 */
export function getAdvisorProviderChain(advisorType, configOverride = null) {
  if (configOverride?.providerChain && Array.isArray(configOverride.providerChain)) {
    const seen = new Set();
    return configOverride.providerChain
      .map((entry) => {
        if (!SUPPORTED_PROVIDERS.has(entry.provider)) {
          throw new LlmError(
            400,
            `Unsupported LLM provider: ${entry.provider}`,
            'LLM_INVALID_CONFIG',
            { retryable: false }
          );
        }
        if (seen.has(entry.provider)) {
          throw new LlmError(
            400,
            `Duplicate provider in LLM fallback chain: ${entry.provider}`,
            'LLM_INVALID_CONFIG',
            { retryable: false }
          );
        }
        seen.add(entry.provider);
        const base = buildSingleProviderConfig(entry.provider, advisorType);
        return validateLlmExecutionConfig({
          ...base,
          ...entry,
          maxTokens: entry.maxTokens ?? entry.maxOutputTokens ?? base.maxTokens,
        });
      })
      .filter((c) => c.enabled && Boolean(c.apiKey));
  }

  if (configOverride && !configOverride.providerChain) {
    const base = buildSingleProviderConfig(
      configOverride.provider || 'openrouter',
      advisorType
    );
    const merged = validateLlmExecutionConfig({
      ...base,
      ...configOverride,
      maxTokens: configOverride.maxTokens ?? configOverride.maxOutputTokens ?? base.maxTokens,
    });
    return merged.enabled && merged.apiKey ? [merged] : [];
  }

  const primary = env.llm.primaryProvider || 'openrouter';
  const fallbacks = Array.isArray(env.llm.fallbackProviders) ? env.llm.fallbackProviders : ['gemini'];
  const order = validateProviderOrder(primary, fallbacks);

  const chain = [];
  for (const providerName of order) {
    const cfg = buildSingleProviderConfig(providerName, advisorType);
    if (cfg.enabled && cfg.apiKey) {
      chain.push(cfg);
    }
  }
  return chain;
}
