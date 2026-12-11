import { invokeAdvisorLlm } from '../../llm/llmClient.js';
import {
  CROP_ROTATION_PROMPT_VERSION,
  CROP_ROTATION_SYSTEM_PROMPT,
  buildCropRotationUserPrompt
} from './cropRotation.prompt.js';
import {
  CROP_ROTATION_SCHEMA_VERSION,
  CROP_ROTATION_RESPONSE_FORMAT,
  cropRotationLlmOutputSchema
} from './cropRotation.schema.js';
import { validateCropRotationGuardrails } from './cropRotation.guardrails.js';

export function prepareCropRotationLlmContext({
  currentCrop = null,
  previousCrops = [],
  cropHistory = [],
  season = null,
  snapshot = null,
  soilBaseline = null,
  kbEntries = []
}) {
  return {
    currentCrop,
    previousCrops,
    cropHistory: cropHistory.map((c) => ({
      cropName: c.cropName,
      cropFamily: c.cropFamily || null,
      status: c.status,
      season: c.season || null,
      plantingDate: c.plantingDate || null,
      expectedHarvestDate: c.expectedHarvestDate || null
    })),
    season,
    farmIntelligence: snapshot
      ? {
          snapshotVersion: snapshot.snapshotVersion ?? null,
          soilMetrics: snapshot.soilMetrics || {},
          vegetationMetrics: snapshot.vegetationMetrics || {},
          terrainMetrics: snapshot.terrainMetrics || {},
          dataQuality: snapshot.dataQuality || {},
          limitations: snapshot.limitations || []
        }
      : null,
    soilHealthAssessment: soilBaseline
      ? {
          assessmentVersion: soilBaseline.assessmentVersion ?? null,
          assessmentStatus: soilBaseline.assessmentStatus ?? null,
          findings: soilBaseline.findings || [],
          limitations: soilBaseline.limitations || []
        }
      : null,
    knowledgeBaseEntries: kbEntries.map((entry) => ({
      recommendedNextCrop: entry.recommendedNextCrop || entry.cropName,
      recommendedCropFamily: entry.recommendedCropFamily || entry.cropFamily,
      compatibilityStatus: entry.compatibilityStatus,
      explanation: entry.explanation || null,
      suitableSeasons: entry.suitableSeasons || [],
      soilConsiderations: entry.soilConsiderations || [],
      waterConsiderations: entry.waterConsiderations || [],
      benefits: entry.benefits || [],
      risks: entry.risks || [],
      sourceReferences: entry.sourceReferences || []
    }))
  };
}

export async function invokeCropRotationLlm({
  currentCrop = null,
  previousCrops = [],
  cropHistory = [],
  season = null,
  snapshot = null,
  soilBaseline = null,
  kbEntries = [],
  knowledgeBaseVersion = null,
  farmId,
  advisorRunId = null,
  fetchImpl,
  configOverride
}) {
  const contextPayload = prepareCropRotationLlmContext({
    currentCrop,
    previousCrops,
    cropHistory,
    season,
    snapshot,
    soilBaseline,
    kbEntries
  });
  const userPrompt = buildCropRotationUserPrompt(contextPayload);

  return invokeAdvisorLlm({
    advisorType: 'crop_rotation',
    advisorRunId,
    farmId,
    systemPrompt: CROP_ROTATION_SYSTEM_PROMPT,
    userContextPayload: {
      promptText: userPrompt,
      ...contextPayload
    },
    promptVersion: CROP_ROTATION_PROMPT_VERSION,
    schemaVersion: CROP_ROTATION_SCHEMA_VERSION,
    knowledgeBaseVersion,
    outputSchema: cropRotationLlmOutputSchema,
    guardrailValidator: (output) => validateCropRotationGuardrails(output, contextPayload),
    responseFormat: CROP_ROTATION_RESPONSE_FORMAT,
    fetchImpl,
    configOverride
  });
}
