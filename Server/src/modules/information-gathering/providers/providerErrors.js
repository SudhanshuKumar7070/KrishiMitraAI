import env from '../../../config/env.js';

export class ProviderError extends Error {
  constructor({
    provider,
    code,
    message,
    retryable = false,
    retryAfterMs = null,
    statusCode = 502,
  }) {
    super(message);
    this.name = 'ProviderError';
    this.provider = provider;
    this.code = code;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
    this.statusCode = statusCode;
  }
}

export function parseRetryAfterMs(headerValue) {
  if (!headerValue) return null;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(headerValue);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

export async function fetchWithTimeout(
  url,
  options = {},
  {
    provider,
    timeoutMs = env.providers.requestTimeoutMs,
    fetchImpl = fetch,
  }
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetchImpl(url, {
      ...options,
      signal: controller.signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new ProviderError({
        provider,
        code: 'PROVIDER_TIMEOUT',
        message: `${provider} request timed out after ${timeoutMs}ms`,
        retryable: true,
        statusCode: 504,
      });
    }
    throw new ProviderError({
      provider,
      code: 'PROVIDER_NETWORK_ERROR',
      message: `${provider} network request failed: ${err.message}`,
      retryable: true,
      statusCode: 503,
    });
  } finally {
    clearTimeout(timer);
  }
}
