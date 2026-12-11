import { LlmValidationError } from '../../llm/llmErrors.js';

const NUMERICAL_CONFIDENCE_PATTERN = /\bconfidence\s*(?:score|level)?\s*(?:is|of|:|=)?\s*\d+(?:\.\d+)?%?/i;

export function validateCompanionPlantingGuardrails(output, contextPayload) {
  const violations = [];
  const kbEntries = contextPayload?.knowledgeBaseEntries || [];

  const kbByCompanion = new Map();
  for (const entry of kbEntries) {
    const key = String(entry.companionCrop || '').trim().toLowerCase();
    if (key) {
      kbByCompanion.set(key, entry);
    }
  }

  const fp = output.farmerPresentation;
  const fpTexts = fp
    ? [
        fp.recommendationTitle,
        fp.recommendationSummary,
        fp.whyThisHelps || '',
        ...(fp.actionSteps || []),
        ...(fp.limitations || []),
      ]
    : [];

  const combinedText = [
    output.summary,
    ...output.recommendations.map((r) => `${r.reasoning} ${r.benefits.join(' ')} ${r.potentialRisks.join(' ')}`),
    ...fpTexts,
  ].join('\n');

  if (NUMERICAL_CONFIDENCE_PATTERN.test(combinedText)) {
    violations.push('Invented numerical confidence score is not permitted');
  }

  if (kbEntries.length === 0 && output.recommendations.length > 0) {
    violations.push('Cannot output companion recommendations when no KB entries were supplied');
  }

  for (const rec of output.recommendations) {
    const key = rec.companionCrop.trim().toLowerCase();
    const kbEntry = kbByCompanion.get(key);

    if (!kbEntry) {
      violations.push(`Companion crop "${rec.companionCrop}" is not in the supplied knowledge base`);
      continue;
    }

    if (kbEntry.compatibilityStatus && rec.compatibilityStatus !== kbEntry.compatibilityStatus) {
      violations.push(
        `Compatibility status mismatch for "${rec.companionCrop}": expected "${kbEntry.compatibilityStatus}", got "${rec.compatibilityStatus}"`
      );
    }

    const kbRefs = new Set((kbEntry.sourceReferences || []).map((s) => String(s).trim().toLowerCase()));
    const hasValidRef = rec.evidenceReferences.some((ref) => kbRefs.has(String(ref).trim().toLowerCase()));
    if (kbRefs.size > 0 && !hasValidRef) {
      violations.push(`Recommendation for "${rec.companionCrop}" must cite at least one supplied KB sourceReference`);
    }
  }

  if (violations.length > 0) {
    throw new LlmValidationError(
      `Companion Planting LLM output failed domain guardrails: ${violations.join('; ')}`,
      { advisorType: 'companion_planting', details: { violations } }
    );
  }

  return output;
}
