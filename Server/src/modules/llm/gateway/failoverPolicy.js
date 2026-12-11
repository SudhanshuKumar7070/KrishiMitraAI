const NON_FAILOVER_CODES = new Set([
  'LLM_INVALID_REQUEST',
  'LLM_INVALID_CONFIG',
  'LLM_CANCELLED',
]);

/**
 * Determines whether the gateway should fail over to the next configured provider.
 */
export function shouldFailoverToNextProvider(err, { hasNextProvider, deadlineAt }) {
  if (!hasNextProvider) return false;
  if (Date.now() + 50 >= deadlineAt) return false;
  if (err?.code && NON_FAILOVER_CODES.has(err.code)) return false;
  return true;
}
