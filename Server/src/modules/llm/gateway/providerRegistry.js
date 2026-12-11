import { OpenRouterProvider } from '../providers/openRouter.provider.js';
import { GeminiProvider } from '../providers/gemini.provider.js';
import { LlmError } from '../llmErrors.js';

export function createProviderRegistry({ fetchImpl = fetch, customProviders = {} } = {}) {
  const registry = new Map();

  registry.set(
    'openrouter',
    customProviders.openrouter || new OpenRouterProvider({ fetchImpl })
  );
  registry.set(
    'gemini',
    customProviders.gemini || new GeminiProvider({ fetchImpl })
  );

  return {
    get(providerName) {
      const adapter = registry.get(providerName);
      if (!adapter) {
        throw new LlmError(400, `Unsupported LLM provider: ${providerName}`, 'LLM_INVALID_CONFIG', {
          retryable: false,
        });
      }
      return adapter;
    },
    has(providerName) {
      return registry.has(providerName);
    },
  };
}
