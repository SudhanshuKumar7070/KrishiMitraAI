import { LlmValidationError } from '../../llm/llmErrors.js';

const NUMERICAL_CONFIDENCE_PATTERN = /\bconfidence\s*(?:score|level)?\s*(?:is|of|:|=)?\s*\d+(?:\.\d+)?%?/i;

export function validateCropRotationGuardrails(output, contextPayload) {
  const violations = [];
  const kbEntries = contextPayload?.knowledgeBaseEntries || [];

  const kbByCrop = new Map();
  for (const entry of kbEntries) {
    const key = String(entry.recommendedNextCrop || entry.cropName || '').trim().toLowerCase();
    if (key) {
      kbByCrop.set(key, entry);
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
    ...output.recommendations.map((r) => `${r.reasoning} ${r.benefits.join(' ')} ${r.risks.join(' ')}`),
    ...fpTexts,
  ].join('\n');

  if (NUMERICAL_CONFIDENCE_PATTERN.test(combinedText)) {
    violations.push('Invented numerical confidence score is not permitted');
  }

  if (kbEntries.length === 0 && output.recommendations.length > 0) {
    violations.push('Cannot output rotation recommendations when no KB entries were supplied');
  }

  for (const rec of output.recommendations) {
    const key = rec.recommendedNextCrop.trim().toLowerCase();
    const kbEntry = kbByCrop.get(key);

    if (!kbEntry) {
      violations.push(`Recommended crop "${rec.recommendedNextCrop}" is not in the supplied knowledge base`);
      continue;
    }

    if (kbEntry.compatibilityStatus === 'not_recommended' || kbEntry.compatibilityStatus === 'insufficient_evidence') {
      violations.push(`Crop "${rec.recommendedNextCrop}" is marked "${kbEntry.compatibilityStatus}" and cannot be recommended`);
      continue;
    }

    if (kbEntry.compatibilityStatus && rec.compatibilityStatus !== kbEntry.compatibilityStatus) {
      violations.push(
        `Compatibility status mismatch for "${rec.recommendedNextCrop}": expected "${kbEntry.compatibilityStatus}", got "${rec.compatibilityStatus}"`
      );
    }

    const expectedFamily = String(kbEntry.recommendedCropFamily || kbEntry.cropFamily || '').trim().toLowerCase();
    if (expectedFamily && rec.recommendedCropFamily.trim().toLowerCase() !== expectedFamily) {
      violations.push(
        `Crop family mismatch for "${rec.recommendedNextCrop}": expected "${kbEntry.recommendedCropFamily || kbEntry.cropFamily}"`
      );
    }

    const kbRefs = new Set((kbEntry.sourceReferences || []).map((s) => String(s).trim().toLowerCase()));
    const hasValidRef = rec.evidenceReferences.some((ref) => kbRefs.has(String(ref).trim().toLowerCase()));
    if (kbRefs.size > 0 && !hasValidRef) {
      violations.push(`Recommendation for "${rec.recommendedNextCrop}" must cite at least one supplied KB sourceReference`);
    }
  }

  if (violations.length > 0) {
    throw new LlmValidationError(
      `Crop Rotation LLM output failed domain guardrails: ${violations.join('; ')}`,
      { advisorType: 'crop_rotation', details: { violations } }
    );
  }

  return output;
}
