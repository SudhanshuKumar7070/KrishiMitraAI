import { z } from 'zod';

export const FARMER_PRESENTATION_VERSION = 'farmer-presentation-v1.0';

export const farmDataExplanationItemSchema = z.object({
  metricKey: z.string().min(1).max(100),
  label: z.string().min(2).max(160),
  valueDisplay: z.string().min(1).max(160),
  sourceType: z.enum([
    'measured',
    'provider_observation',
    'derived',
    'modelled',
    'simulated',
    'unavailable',
  ]),
  explanation: z.string().min(5).max(600),
});

export const farmerPresentationSchema = z.object({
  language: z.enum(['en', 'hi']).default('en'),
  recommendationTitle: z.string().min(3).max(200),
  recommendationSummary: z.string().min(10).max(1800),
  whyThisHelps: z.string().min(10).max(1800).optional(),
  farmDataExplanation: z.array(farmDataExplanationItemSchema).max(12).default([]),
  actionSteps: z.array(z.string().min(3).max(600)).max(12).default([]),
  limitations: z.array(z.string().min(3).max(600)).max(12).default([]),
  evidenceReferences: z.array(z.string().min(1).max(300)).max(30).default([]),
});

function formatKelvinToCelsiusDisplay(kelvinValue) {
  if (typeof kelvinValue !== 'number' || !Number.isFinite(kelvinValue)) {
    return null;
  }
  const celsius = (kelvinValue - 273.15).toFixed(1);
  return `${celsius} °C (${kelvinValue.toFixed(2)} K)`;
}

function formatMetricValueDisplay(metricKey, metricObj) {
  if (!metricObj || metricObj.value === null || metricObj.value === undefined) {
    return 'Unavailable';
  }
  if (
    typeof metricObj.value === 'number' &&
    (metricKey.toLowerCase().includes('temp') || String(metricObj.unit || '').toUpperCase() === 'K')
  ) {
    return formatKelvinToCelsiusDisplay(metricObj.value) || `${metricObj.value} K`;
  }
  const val =
    typeof metricObj.value === 'number'
      ? Number.isInteger(metricObj.value)
        ? String(metricObj.value)
        : metricObj.value.toFixed(3).replace(/\.?0+$/, '')
      : String(metricObj.value);
  return metricObj.unit ? `${val} ${metricObj.unit}` : val;
}

const METRIC_PLAIN_EXPLANATIONS = {
  soilMoisture: {
    label: 'Soil Moisture (Surface Estimate)',
    explanation:
      'Estimated amount of water in the top soil layer from a weather/provider model (not a direct field sensor reading).',
  },
  moistureSurface: {
    label: 'Soil Moisture (Surface Estimate)',
    explanation:
      'Estimated amount of water in the top soil layer from a weather/provider model (not a direct field sensor reading).',
  },
  moisture10cm: {
    label: 'Soil Moisture (10 cm Depth Estimate)',
    explanation:
      'Estimated moisture around 10 cm root depth from a provider model (not an in-field probe measurement).',
  },
  surfaceTemperature: {
    label: 'Surface Temperature (Modelled)',
    explanation:
      'Estimated land surface temperature from a provider model, shown in °C with the original Kelvin value preserved.',
  },
  soilTemperature10cm: {
    label: 'Soil Temperature (10 cm Estimate)',
    explanation:
      'Estimated soil temperature at 10 cm depth from a provider model, shown in °C with original Kelvin preserved.',
  },
  ndvi: {
    label: 'Vegetation Greenness (NDVI)',
    explanation:
      'Satellite-based indication of how green and dense the plant cover appears. It does not directly measure soil fertility or nutrients.',
  },
  savi: {
    label: 'Soil-Adjusted Vegetation Cover (SAVI)',
    explanation:
      'Satellite vegetation greenness adjusted for visible soil brightness between plants.',
  },
  bsi: {
    label: 'Exposed / Bare Soil Indicator (BSI)',
    explanation:
      'Satellite indication of how much bare soil is exposed at the surface; bare soil alone is not proof of soil degradation.',
  },
  ndmi: {
    label: 'Vegetation Moisture Signal (NDMI)',
    explanation:
      'Satellite signal of water content in plant leaves, not a direct measurement of deep soil water.',
  },
  elevation: {
    label: 'Field Elevation',
    explanation: 'Average height of the land above sea level from Copernicus elevation data.',
  },
  slope: {
    label: 'Land Slope',
    explanation: 'How steep or flat the land is, which influences rainwater runoff and erosion risk.',
  },
};

export function extractFarmDataExplanationsFromSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') {
    return [];
  }

  const items = [];
  const groups = [
    snapshot.soilMetrics || {},
    snapshot.vegetationMetrics || {},
    snapshot.terrainMetrics || {},
  ];

  for (const group of groups) {
    for (const [key, metric] of Object.entries(group)) {
      if (!metric || typeof metric !== 'object') continue;
      const meta = METRIC_PLAIN_EXPLANATIONS[key];
      if (!meta) continue;
      const hasValue = metric.value !== null && metric.value !== undefined;
      items.push({
        metricKey: key,
        label: meta.label,
        valueDisplay: formatMetricValueDisplay(key, metric),
        sourceType: hasValue ? metric.dataType || 'modelled' : 'unavailable',
        explanation: hasValue
          ? meta.explanation
          : `${meta.explanation} Currently unavailable for this farm boundary.`,
      });
    }
  }

  return items;
}

function dedupeStrings(arr) {
  return Array.from(
    new Set((arr || []).map((v) => String(v || '').trim()).filter(Boolean))
  );
}

export function buildSoilHealthFarmerPresentation({ assessment, snapshot }) {
  const statusTitles = {
    sufficient_evidence: 'Soil & Land Condition Overview',
    limited_evidence: 'Partial Soil & Land Overview (Some Data Missing)',
    insufficient_data: 'Not Enough Farm Data Yet for a Soil Assessment',
    indicators_requiring_attention: 'Soil & Land Conditions Needing Attention',
  };

  const summaryText =
    typeof assessment?.summary === 'string'
      ? assessment.summary
      : assessment?.summary?.text || 'Soil health assessment generated from available farm data.';

  const findings = Array.isArray(assessment?.findings) ? assessment.findings : [];
  const actionSteps = dedupeStrings(findings.map((f) => f.guidance));
  const evidenceRefs = dedupeStrings(findings.flatMap((f) => f.evidenceKeys || []));
  const limitations = dedupeStrings([
    ...(assessment?.limitations || []),
    ...(assessment?.summary?.missingInformation || []).map((m) => `Missing information: ${m}`),
  ]);

  const whyParts = findings
    .filter((f) => f.category !== 'data_gap')
    .slice(0, 3)
    .map((f) => `${f.title}: ${f.observation}`);

  return {
    language: 'en',
    recommendationTitle:
      statusTitles[assessment?.assessmentStatus] || 'Soil & Land Condition Overview',
    recommendationSummary: summaryText,
    whyThisHelps:
      whyParts.length > 0
        ? whyParts.join(' ')
        : 'Only limited or missing environmental indicators were available, so no strong soil condition claims can be made yet.',
    farmDataExplanation: extractFarmDataExplanationsFromSnapshot(snapshot),
    actionSteps:
      actionSteps.length > 0
        ? actionSteps
        : ['Collect provider data or perform a laboratory soil test before making nutrient or amendment decisions.'],
    limitations:
      limitations.length > 0
        ? limitations
        : ['Satellite and weather-model indicators cannot replace laboratory testing for soil pH, NPK, or organic carbon.'],
    evidenceReferences: evidenceRefs,
  };
}

export function buildCompanionPlantingFarmerPresentation({ result, snapshot }) {
  const recs = Array.isArray(result?.recommendations) ? result.recommendations : [];
  const topNames = recs.slice(0, 3).map((r) => r.companionCrop);
  const title =
    recs.length > 0
      ? `Companion Crops for ${result.primaryCrop || 'Your Crop'}: ${topNames.join(', ')}`
      : `Companion Planting Review for ${result?.primaryCrop || 'Your Crop'}`;

  const whyParts = recs.slice(0, 3).map((r) => {
    const benefits = (r.benefits || []).slice(0, 2).join('; ');
    return benefits
      ? `${r.companionCrop} (${r.compatibilityStatus.replace(/_/g, ' ')}): ${benefits}.`
      : `${r.companionCrop}: ${r.reasoning || ''}`;
  });

  const actionSteps = dedupeStrings(
    recs.flatMap((r) => r.plantingConsiderations || [])
  );
  const evidenceRefs = dedupeStrings(
    recs.flatMap((r) => r.evidenceReferences || [])
  );

  return {
    language: 'en',
    recommendationTitle: title,
    recommendationSummary: result?.summary || 'Companion planting guidance based on verified crop compatibility.',
    whyThisHelps:
      whyParts.length > 0
        ? whyParts.join(' ')
        : 'No verified companion crop entries matched the current crop in our knowledge base.',
    farmDataExplanation: extractFarmDataExplanationsFromSnapshot(snapshot),
    actionSteps:
      actionSteps.length > 0
        ? actionSteps
        : ['Record your active crop and confirm local field spacing before intercropping.'],
    limitations: dedupeStrings(result?.limitations || []),
    evidenceReferences: evidenceRefs,
  };
}

export function buildCropRotationFarmerPresentation({ result, snapshot }) {
  const recs = Array.isArray(result?.recommendations) ? result.recommendations : [];
  const topNames = recs.slice(0, 3).map((r) => r.recommendedNextCrop);
  const title =
    recs.length > 0
      ? `Suggested Next Crops: ${topNames.join(', ')}`
      : 'Crop Rotation Review (Insufficient History or Evidence)';

  const whyParts = recs.slice(0, 3).map((r) => {
    const benefits = (r.benefits || []).slice(0, 2).join('; ');
    return benefits
      ? `${r.recommendedNextCrop}: ${benefits}.`
      : `${r.recommendedNextCrop}: ${r.reasoning || ''}`;
  });

  const actionSteps = dedupeStrings(
    recs.flatMap((r) => [
      ...(r.plantingConsiderations || []),
      ...(r.seasonalConsiderations || []),
      ...(r.waterConsiderations || []),
    ])
  );
  const evidenceRefs = dedupeStrings(
    recs.flatMap((r) => r.evidenceReferences || [])
  );

  return {
    language: 'en',
    recommendationTitle: title,
    recommendationSummary: result?.summary || 'Crop rotation guidance based on your recorded crop history.',
    whyThisHelps:
      whyParts.length > 0
        ? whyParts.join(' ')
        : 'Rotating away from repeating the same crop family helps reduce recurring pest and disease buildup when supported by local conditions.',
    farmDataExplanation: extractFarmDataExplanationsFromSnapshot(snapshot),
    actionSteps:
      actionSteps.length > 0
        ? actionSteps
        : ['Record your recent harvested and active crops so rotation options can be tailored accurately.'],
    limitations: dedupeStrings(result?.limitations || []),
    evidenceReferences: evidenceRefs,
  };
}

export function buildSoilRestorationFarmerPresentation({ result, snapshot }) {
  const recs = Array.isArray(result?.recommendations) ? result.recommendations : [];
  const topPractices = recs.slice(0, 3).map((r) => r.practiceName);
  const title =
    recs.length > 0
      ? `Recommended Soil Care Practices: ${topPractices.join(', ')}`
      : 'Soil Restoration Review';

  const whyParts = recs.slice(0, 3).map((r) => {
    const benefits = (r.expectedBenefits || []).slice(0, 2).join('; ');
    return benefits ? `${r.practiceName}: ${benefits}.` : `${r.practiceName}: ${r.reasoning || ''}`;
  });

  const actionSteps = dedupeStrings(
    recs.flatMap((r) => r.prerequisites || [])
  );
  const evidenceRefs = dedupeStrings(
    recs.flatMap((r) => r.evidenceReferences || [])
  );
  const limitations = dedupeStrings([
    ...(result?.limitations || []),
    ...recs.flatMap((r) => r.limitationsAndRisks || []),
  ]);

  return {
    language: 'en',
    recommendationTitle: title,
    recommendationSummary:
      result?.summary || 'Soil restoration guidance based on available land and crop indicators.',
    whyThisHelps:
      whyParts.length > 0
        ? whyParts.join(' ')
        : 'Available indicators do not justify recommending intensive restoration practices without on-site soil inspection.',
    farmDataExplanation: extractFarmDataExplanationsFromSnapshot(snapshot),
    actionSteps:
      actionSteps.length > 0
        ? actionSteps
        : ['Inspect soil structure on-site and consider laboratory soil testing before choosing soil amendments.'],
    limitations,
    evidenceReferences: evidenceRefs,
  };
}

/**
 * Merges LLM-provided farmerPresentation (when present) with deterministic snapshot
 * data explanations and preserved evidence references so science/values are never lost.
 */
export function mergeFarmerPresentation(llmPresentation, fallbackPresentation) {
  if (!llmPresentation || typeof llmPresentation !== 'object') {
    return fallbackPresentation;
  }

  return {
    language: llmPresentation.language || fallbackPresentation.language || 'en',
    recommendationTitle:
      llmPresentation.recommendationTitle || fallbackPresentation.recommendationTitle,
    recommendationSummary:
      llmPresentation.recommendationSummary || fallbackPresentation.recommendationSummary,
    whyThisHelps: llmPresentation.whyThisHelps || fallbackPresentation.whyThisHelps,
    farmDataExplanation:
      fallbackPresentation.farmDataExplanation?.length > 0
        ? fallbackPresentation.farmDataExplanation
        : llmPresentation.farmDataExplanation || [],
    actionSteps:
      llmPresentation.actionSteps?.length > 0
        ? llmPresentation.actionSteps
        : fallbackPresentation.actionSteps || [],
    limitations: dedupeStrings([
      ...(llmPresentation.limitations || []),
      ...(fallbackPresentation.limitations || []),
    ]),
    evidenceReferences: dedupeStrings([
      ...(fallbackPresentation.evidenceReferences || []),
      ...(llmPresentation.evidenceReferences || []),
    ]),
  };
}
