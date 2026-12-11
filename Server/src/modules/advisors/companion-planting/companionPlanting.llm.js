import { invokeAdvisorLlm } from '../../llm/llmClient.js';
import {
  COMPANION_PLANTING_PROMPT_VERSION,
  COMPANION_PLANTING_SYSTEM_PROMPT,
  buildCompanionPlantingUserPrompt
} from './companionPlanting.prompt.js';
import {
  COMPANION_PLANTING_SCHEMA_VERSION,
  COMPANION_PLANTING_RESPONSE_FORMAT,
  companionPlantingLlmOutputSchema
} from './companionPlanting.schema.js';
import { validateCompanionPlantingGuardrails } from './companionPlanting.guardrails.js';

export function prepareCompanionPlantingLlmContext({
  primaryCrop,
  cropFamily = null,
  season = null,
  snapshot = null,
  soilBaseline = null,
  kbEntries = []
}) {
  return {
    primaryCrop,
    cropFamily,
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
      primaryCrop: entry.primaryCrop,
      companionCrop: entry.companionCrop,
      compatibilityStatus: entry.compatibilityStatus,
      documentedBenefits: entry.documentedBenefits || [],
      potentialCompetitionOrRisks: entry.potentialCompetitionOrRisks || [],
      growingConditionConsiderations: entry.growingConditionConsiderations || [],
      sourceReferences: entry.sourceReferences || []
    }))
  };
}

export async function invokeCompanionPlantingLlm({
  primaryCrop,
  cropFamily = null,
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
  const contextPayload = prepareCompanionPlantingLlmContext({
    primaryCrop,
    cropFamily,
    season,
    snapshot,
    soilBaseline,
    kbEntries
  });
  const userPrompt = buildCompanionPlantingUserPrompt(contextPayload);

  return invokeAdvisorLlm({
    advisorType: 'companion_planting',
    advisorRunId,
    farmId,
    systemPrompt: COMPANION_PLANTING_SYSTEM_PROMPT,
    userContextPayload: {
      promptText: userPrompt,
      ...contextPayload
    },
    promptVersion: COMPANION_PLANTING_PROMPT_VERSION,
    schemaVersion: COMPANION_PLANTING_SCHEMA_VERSION,
    knowledgeBaseVersion,
    outputSchema: companionPlantingLlmOutputSchema,
    guardrailValidator: (output) => validateCompanionPlantingGuardrails(output, contextPayload),
    responseFormat: COMPANION_PLANTING_RESPONSE_FORMAT,
    fetchImpl,
    configOverride
  });
}
