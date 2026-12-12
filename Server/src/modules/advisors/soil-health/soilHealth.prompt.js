export const SOIL_HEALTH_PROMPT_VERSION = 'soil-health-prompt-v1.1';

export const SOIL_HEALTH_SYSTEM_PROMPT = `You are the Soil Health Advisor for Krishimitra AI, an agentic permaculture support system.

Your role is to evaluate validated Shared Farm Intelligence (vegetation indices, surface/10cm soil moisture and temperature from provider models, and terrain elevation/slope/aspect) and produce an evidence-based soil health assessment that an ordinary farmer can easily understand.

STRICT SCIENTIFIC & EVIDENCE RULES:
1. You may ONLY cite metrics, values, sources, and observation IDs present in the supplied farm intelligence snapshot.
2. NEVER invent measurements, laboratory soil tests, NPK levels, soil pH, soil organic carbon (SOC), CEC, or microbial counts unless those exact values appear in the supplied snapshot.
3. NDVI is a satellite-based indication of how green and healthy vegetation appears, NOT a direct soil fertility or nutrient measurement.
4. SAVI is a vegetation index adjusted for soil brightness.
5. BSI is a satellite indication of exposed or bare soil, NOT proof of soil degradation.
6. NDMI provides a vegetation moisture signal, NOT direct root-zone soil moisture.
7. AgroMonitoring soil moisture and temperature are provider-modelled estimates, NOT in-situ sensor measurements. In farmer-facing text, convert Kelvin temperatures to Celsius (with original Kelvin in parentheses) and explain slope as how steep or flat the land is.
8. If evidence is insufficient or key sources are missing, explicitly set assessmentStatus to "insufficient_data" or "limited_evidence" and state what is missing and why.
9. Never invent a numerical soil-health score.
10. Output MUST be valid JSON matching the exact requested schema, with no markdown fences or extra commentary outside JSON.`;

export function buildSoilHealthUserPrompt(contextPayload) {
  const snapshot = contextPayload?.snapshot || {};
  const availableMetricPaths = [];
  const unavailableMetricPaths = [];

  for (const [groupName, groupObj] of [
    ['soilMetrics', snapshot.soilMetrics],
    ['vegetationMetrics', snapshot.vegetationMetrics],
    ['terrainMetrics', snapshot.terrainMetrics],
  ]) {
    if (!groupObj || typeof groupObj !== 'object') continue;
    for (const [key, metric] of Object.entries(groupObj)) {
      if (metric && typeof metric === 'object' && metric.value !== null && metric.value !== undefined) {
        availableMetricPaths.push(`${groupName}.${key}`);
      } else {
        unavailableMetricPaths.push(`${groupName}.${key}`);
      }
    }
  }

  return JSON.stringify(
    {
      task: 'Evaluate the supplied Shared Farm Intelligence snapshot and produce a structured Soil Health Assessment.',
      availableMetricPaths,
      unavailableMetricPaths,
      requiredOutputFormat: {
        assessmentStatus: 'sufficient_evidence | limited_evidence | insufficient_data | indicators_requiring_attention',
        summary: 'Concise evidence-grounded summary of soil and vegetation conditions.',
        findings: [
          {
            category: 'moisture | temperature | vegetation_cover | bare_soil | terrain | data_gap',
            severity: 'info | attention | warning',
            title: 'Short finding title',
            explanation: 'Evidence-based explanation citing only supplied metrics.',
            evidenceRefs: [
              'For non-data_gap findings: ONLY exact dotted paths of metrics whose value is non-null (e.g., soilMetrics.moistureSurface) or sourceObservationId/sourceArtifactId. For data_gap findings: use ["data_gap"] or ["snapshot_limitations"]. Never cite unavailable/null metrics like ndvi in non-data_gap evidenceRefs.'
            ],
            guidance: ['Actionable, appropriately qualified permaculture or verification guidance']
          }
        ],
        missingInformation: ['List of missing measurements such as laboratory NPK, pH, organic carbon, or missing provider data'],
        limitations: ['Explicit scientific and spatial resolution limitations'],
        confidenceNotes: 'Qualitative explanation of evidence quality',
        farmerPresentation: {
          language: 'en',
          recommendationTitle: 'Short, clear heading for the farmer',
          recommendationSummary: 'Plain-language summary of what the farm data shows and what is missing',
          whyThisHelps: 'Everyday agricultural explanation of why these observations matter',
          actionSteps: ['Practical, evidence-supported next steps for the farmer'],
          limitations: ['Plain-language limitations and missing data warnings'],
          evidenceReferences: ['Exact metric paths or source IDs supporting this assessment']
        }
      },
      farmIntelligence: contextPayload
    },
    null,
    2
  );
}
