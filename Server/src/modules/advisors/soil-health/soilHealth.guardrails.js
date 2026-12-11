import { LlmValidationError } from '../../llm/llmErrors.js';

const FORBIDDEN_SOIL_CLAIM_PATTERNS = [
  { pattern: /\b(?:nitrogen|phosphorus|potassium|npk)\s+(?:is|are|level|deficien|excess|high|low|adequate)\b/i, label: 'unsupported NPK claim' },
  { pattern: /\bsoil\s*pH\s*(?:is|of|=|:)\s*\d/i, label: 'unsupported soil pH value' },
  { pattern: /\borganic\s+carbon\s*(?:is|of|=|:)\s*\d/i, label: 'unsupported organic carbon value' },
  { pattern: /\bndvi\s+(?:proves|shows|indicates|measures)\s+(?:high|low|good|poor)?\s*(?:soil\s+fertility|nutrients)\b/i, label: 'NDVI equated to soil fertility' },
  { pattern: /\b(?:soil\s+health\s+score|fertility\s+score)\s*(?:is|of|:)?\s*\d+/i, label: 'invented numerical soil-health score' }
];

function collectValidEvidenceTokens(contextPayload) {
  const tokens = new Set();
  const snapshot = contextPayload?.snapshot || contextPayload || {};

  const addKeys = (obj, prefix) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [key, val] of Object.entries(obj)) {
      if (
        val !== null &&
        val !== undefined &&
        (typeof val !== 'object' || (val.value !== null && val.value !== undefined))
      ) {
        tokens.add(key);
        tokens.add(`${prefix}.${key}`);
      }
    }
  };

  addKeys(snapshot.soilMetrics, 'soilMetrics');
  addKeys(snapshot.vegetationMetrics, 'vegetationMetrics');
  addKeys(snapshot.terrainMetrics, 'terrainMetrics');

  for (const id of snapshot.sourceObservationIds || []) {
    tokens.add(String(id));
  }
  for (const id of snapshot.sourceArtifactIds || []) {
    tokens.add(String(id));
  }
  if (snapshot.snapshotId) tokens.add(String(snapshot.snapshotId));
  if (snapshot.dataQuality?.status) tokens.add(String(snapshot.dataQuality.status));

  // Allow explicit data_gap marker when snapshot lacks metrics
  tokens.add('data_gap');
  tokens.add('snapshot_limitations');

  return tokens;
}

export function validateSoilHealthGuardrails(output, contextPayload) {
  const violations = [];
  const validTokens = collectValidEvidenceTokens(contextPayload);

  const fp = output.farmerPresentation;
  const fpTexts = fp
    ? [
        fp.recommendationTitle,
        fp.recommendationSummary,
        fp.whyThisHelps || '',
        ...(fp.actionSteps || []),
        ...(fp.limitations || []),
        ...(fp.farmDataExplanation || []).map((item) => item.explanation),
      ]
    : [];

  const combinedText = [
    output.summary,
    output.confidenceNotes,
    ...output.findings.map((f) => `${f.title} ${f.explanation} ${f.guidance.join(' ')}`),
    ...fpTexts,
  ].join('\n');

  for (const rule of FORBIDDEN_SOIL_CLAIM_PATTERNS) {
    if (rule.pattern.test(combinedText)) {
      violations.push(`Guardrail violation: ${rule.label}`);
    }
  }

  for (const finding of output.findings) {
    if (finding.category !== 'data_gap') {
      const hasKnownRef = finding.evidenceRefs.some((ref) => {
        if (validTokens.has(ref)) return true;
        for (const token of validTokens) {
          if (ref.includes(token)) return true;
        }
        return false;
      });
      if (!hasKnownRef) {
        violations.push(`Finding "${finding.title}" references unknown evidence: ${finding.evidenceRefs.join(', ')}`);
      }
    }
  }

  if (violations.length > 0) {
    throw new LlmValidationError(
      `Soil Health LLM output failed domain guardrails: ${violations.join('; ')}`,
      { advisorType: 'soil_health', details: { violations } }
    );
  }

  return output;
}
