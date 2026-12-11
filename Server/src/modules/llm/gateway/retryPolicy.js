import { LlmMalformedOutputError, LlmRateLimitError } from '../llmErrors.js';

export function computeJitteredBackoffMs(attempt, baseMs = 500, maxMs = 2500) {
  const exponential = baseMs * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * Math.min(250, exponential * 0.25));
  return Math.min(maxMs, exponential + jitter);
}

/**
 * Determines whether the gateway should retry on the SAME provider.
 * - Network errors, timeouts, and HTTP 5xx are retried up to maxRetries if deadline permits.
 * - HTTP 429 with Retry-After is retried ONLY if retryAfterMs fits within remaining deadline.
 * - HTTP 429 without Retry-After, 400, 401/402/403, empty/reasoning-only/truncated/malformed/Zod/guardrail errors are NOT retried on the same provider.
 */
export function evaluateSameProviderRetry(err, { attempt, maxRetries, deadlineAt, baseBackoffMs = 500 }) {
  if (attempt >= maxRetries) {
    return { shouldRetry: false, delayMs: 0, reason: 'retry_budget_exhausted' };
  }

  if (err instanceof LlmRateLimitError) {
    if (err.retryAfterMs !== null && Date.now() + err.retryAfterMs + 50 < deadlineAt) {
      return { shouldRetry: true, delayMs: err.retryAfterMs, reason: 'rate_limit_retry_after' };
    }
    return { shouldRetry: false, delayMs: 0, reason: 'rate_limit_no_budget_or_header' };
  }

  if (err instanceof LlmMalformedOutputError) {
    return { shouldRetry: false, delayMs: 0, reason: 'malformed_or_empty_output' };
  }

  if (!err.retryable) {
    return { shouldRetry: false, delayMs: 0, reason: 'non_retryable_error' };
  }

  const delayMs = computeJitteredBackoffMs(attempt, baseBackoffMs);
  if (Date.now() + delayMs + 50 >= deadlineAt) {
    return { shouldRetry: false, delayMs: 0, reason: 'insufficient_deadline' };
  }

  return { shouldRetry: true, delayMs, reason: 'transient_error_backoff' };
}
