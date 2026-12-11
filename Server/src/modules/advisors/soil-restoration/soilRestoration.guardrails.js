import { LlmValidationError } from '../../llm/llmErrors.js';

const FORBIDDEN_RESTORATION_CLAIMS = [
  { pattern: /\b(?:nitrogen|phosphorus|potassium|npk)\s+(?:is|are|level|deficien|excess|high|low)\b/i, label: 'unsupported NPK claim' },
  { pattern: /\bsoil\s*pH\s*(?:is|of|=|:)\s*\d/i, label: 'unsupported soil pH value' },
  { pattern: /\borganic\s+carbon\s*(?:is|of|=|:)\s*\d/i, label: 'unsupported organic carbon value' },
  { pattern: /\b(?:restoration\s+score|degradation\s+score)\s*(?:is|of|:)?\s*\d+/i, label: 'invented numerical score' }
];

export function validateSoilRestorationGuardrails(output, contextPayload) {
  const violations = [];
  const practices = contextPayload?.knowledgeBasePractices || [];

  const kbById = new Map();
  for (const p of practices) {
    if (p.practiceId) {
      kbById.set(String(p.practiceId).trim().toLowerCase(), p);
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
    ...output.recommendations.map((r) => `${r.reasoning} ${r.expectedBenefits.join(' ')} ${r.limitationsAndRisks.join(' ')}`),
    ...fpTexts,
  ].join('\n');

  for (const rule of FORBIDDEN_RESTORATION_CLAIMS) {
    if (rule.pattern.test(combinedText)) {
      violations.push(`Guardrail violation: ${rule.label}`);
    }
  }

  if (practices.length === 0 && output.recommendations.length > 0) {
    violations.push('Cannot recommend restoration practices when no KB practices were supplied');
  }

  for (const rec of output.recommendations) {
    const key = rec.practiceId.trim().toLowerCase();
    const kbPractice = kbById.get(key);
    if (!kbPractice) {
      violations.push(`Practice "${rec.practiceId}" is not in the supplied knowledge base`);
      continue;
    }

    if (kbPractice.applicabilityStatus && rec.applicabilityStatus !== kbPractice.applicabilityStatus) {
      violations.push(
        `Applicability status mismatch for "${rec.practiceId}": expected "${kbPractice.applicabilityStatus}", got "${rec.applicabilityStatus}"`
      );
    }

    const kbRefs = new Set((kbPractice.sourceReferences || []).map((s) => String(s).trim().toLowerCase()));
    const hasValidRef = rec.evidenceReferences.some((ref) => kbRefs.has(String(ref).trim().toLowerCase()));
    if (kbRefs.size > 0 && !hasValidRef) {
      violations.push(`Recommendation for "${rec.practiceId}" must cite at least one supplied KB sourceReference`);
    }
  }

  if (violations.length > 0) {
    throw new LlmValidationError(
      `Soil Restoration LLM output failed domain guardrails: ${violations.join('; ')}`,
      { advisorType: 'soil_restoration', details: { violations } }
    );
  }

  return output;
}
