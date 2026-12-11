import env from '../../../config/env.js';
import { ProviderError, fetchWithTimeout } from './providerErrors.js';

let cachedToken = null;
let cachedExpiresAtMs = 0;

export function clearCdseTokenCache() {
  cachedToken = null;
  cachedExpiresAtMs = 0;
}

/**
 * Acquires and caches a Copernicus Data Space Ecosystem (CDSE) OAuth2 access token
 * using client_credentials flow. Never logs client secrets or tokens.
 */
export async function getCdseAccessToken({
  providerName = 'sentinel-2',
  cdseConfig = env.providers.cdse,
  fetchImpl = fetch,
} = {}) {
  if (cachedToken && Date.now() < cachedExpiresAtMs - 60_000) {
    return cachedToken;
  }

  if (!cdseConfig.clientId || !cdseConfig.clientSecret) {
    throw new ProviderError({
      provider: providerName,
      code: 'PROVIDER_NOT_CONFIGURED',
      message: 'CDSE_CLIENT_ID and CDSE_CLIENT_SECRET are required for Copernicus Data Space',
      retryable: false,
      statusCode: 503,
    });
  }

  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: cdseConfig.clientId,
    client_secret: cdseConfig.clientSecret,
  });

  const response = await fetchWithTimeout(
    cdseConfig.tokenUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    },
    { provider: providerName, fetchImpl }
  );

  if (response.status === 401 || response.status === 403 || response.status === 400) {
    throw new ProviderError({
      provider: providerName,
      code: 'PROVIDER_AUTH_FAILED',
      message: 'Copernicus Data Space OAuth authentication failed',
      retryable: false,
      statusCode: 401,
    });
  }

  if (!response.ok) {
    throw new ProviderError({
      provider: providerName,
      code: 'PROVIDER_AUTH_ERROR',
      message: `Copernicus Data Space OAuth endpoint returned HTTP ${response.status}`,
      retryable: response.status >= 500 || response.status === 429,
      statusCode: response.status,
    });
  }

  const data = await response.json().catch(() => null);
  if (!data?.access_token) {
    throw new ProviderError({
      provider: providerName,
      code: 'INVALID_PROVIDER_RESPONSE',
      message: 'Copernicus Data Space OAuth response missing access_token',
      retryable: false,
      statusCode: 502,
    });
  }

  const expiresInSec = Number(data.expires_in) || 3600;
  cachedToken = data.access_token;
  cachedExpiresAtMs = Date.now() + expiresInSec * 1000;

  return cachedToken;
}
