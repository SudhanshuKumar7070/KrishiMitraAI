import { LlmMalformedOutputError, LlmValidationError } from './llmErrors.js';

export function extractJsonFromLlmText(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new LlmMalformedOutputError('LLM returned empty response content');
  }

  let candidate = rawText.trim();
  const fenceMatch = candidate.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    candidate = fenceMatch[1].trim();
  } else {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      candidate = candidate.slice(firstBrace, lastBrace + 1);
    }
  }

  try {
    return JSON.parse(candidate);
  } catch (err) {
    throw new LlmMalformedOutputError(`Failed to parse JSON from LLM output: ${err.message}`);
  }
}

export function parseAndValidateLlmOutput(rawText, zodSchema) {
  const parsed = extractJsonFromLlmText(rawText);
  const result = zodSchema.safeParse(parsed);
  if (!result.success) {
    throw new LlmValidationError('LLM JSON output failed Zod schema validation', result.error.errors);
  }
  return result.data;
}
