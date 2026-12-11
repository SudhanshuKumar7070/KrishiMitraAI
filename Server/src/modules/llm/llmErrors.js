import ApiError from '../../utils/ApiError.js';

export class LlmError extends ApiError {
  constructor(
    statusCode,
    message,
    code,
    { retryable = false, retryAfterMs = null, details = null } = {}
  ) {
    super(statusCode, message, code, details);
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
  }
}

export class LlmRateLimitError extends LlmError {
  constructor(
    message = 'OpenRouter free-tier rate limit reached',
    { retryAfterMs = null, details = null } = {}
  ) {
    super(429, message, 'LLM_RATE_LIMITED', { retryable: false, retryAfterMs, details });
  }
}

export class LlmQuotaExhaustedError extends LlmError {
  constructor(message = 'OpenRouter daily free-tier quota exhausted', details = null) {
    super(503, message, 'LLM_QUOTA_EXHAUSTED', { retryable: false, details });
  }
}

export class LlmUnavailableError extends LlmError {
  constructor(
    message = 'LLM service is currently unavailable',
    retryable = true,
    { code = 'LLM_UNAVAILABLE', details = null } = {}
  ) {
    super(503, message, code, { retryable, details });
  }
}

export class LlmTimeoutError extends LlmError {
  constructor(timeoutMs, details = null) {
    super(504, `OpenRouter request timed out after ${timeoutMs}ms`, 'LLM_TIMEOUT', {
      retryable: true,
      details,
    });
  }
}

export class LlmMalformedOutputError extends LlmError {
  constructor(
    message = 'LLM returned malformed or unparseable JSON output',
    details = null,
    { code = 'LLM_MALFORMED_OUTPUT', retryable = false } = {}
  ) {
    super(502, message, code, { retryable, details });
  }
}

export class LlmValidationError extends LlmError {
  constructor(
    message = 'LLM output failed domain or schema validation',
    details = null,
    { code = 'LLM_VALIDATION_FAILED' } = {}
  ) {
    super(502, message, code, { retryable: false, details });
  }
}
