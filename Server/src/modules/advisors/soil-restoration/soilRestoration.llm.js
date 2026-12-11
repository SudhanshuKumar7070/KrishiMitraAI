import { invokeAdvisorLlm } from '../../llm/llmClient.js';
import {
  SOIL_RESTORATION_PROMPT_VERSION,
  SOIL_RESTORATION_SYSTEM_PROMPT,
  buildSoilRestorationUserPrompt
} from './soilRestoration.prompt.js';
import {
  SOIL_RESTORATION_SCHEMA_VERSION,
  SOIL_RESTORATION_RESPONSE_FORMAT,
  soilRestorationLlmOutputSchema
} from './soilRestoration.schema.js';
import { validateSoilRestorationGuardrails } from './soilRestoration.guardrails.js';

export function prepareSoilRestorationLlmContext({
  snapshot = null,
  soilBaseline = null,
  cropHistory = [],
  focusArea = null,
  kbPractices = []
}) {
  return {
    focusArea,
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
    cropHistory: cropHistory.map((c) => ({
      cropName: c.cropName,
      cropFamily: c.cropFamily || null,
      status: c.status,
      season: c.season || null
    })),
    knowledgeBasePractices: kbPractices.map((p) => ({
      practiceId: p.practiceId,
      practiceName: p.practiceName,
      category: p.category,
      applicabilityStatus: p.applicabilityStatus,
      targetConditions: p.targetConditions || [],
      documentedBenefits: p.documentedBenefits || [],
      limitationsAndRisks: p.limitationsAndRisks || [],
      prerequisites: p.prerequisites || [],
      sourceReferences: p.sourceReferences || []
    }))
  };
}

export async function invokeSoilRestorationLlm({
  snapshot = null,
  soilBaseline = null,
  cropHistory = [],
  focusArea = null,
  kbPractices = [],
  knowledgeBaseVersion = null,
  farmId,
  advisorRunId = null,
  fetchImpl,
  configOverride
}) {
  const contextPayload = prepareSoilRestorationLlmContext({
    snapshot,
    soilBaseline,
    cropHistory,
    focusArea,
    kbPractices
  });
  const userPrompt = buildSoilRestorationUserPrompt(contextPayload);

  return invokeAdvisorLlm({
    advisorType: 'soil_restoration',
    advisorRunId,
    farmId,
    systemPrompt: SOIL_RESTORATION_SYSTEM_PROMPT,
    userContextPayload: {
      promptText: userPrompt,
      ...contextPayload
    },
    promptVersion: SOIL_RESTORATION_PROMPT_VERSION,
    schemaVersion: SOIL_RESTORATION_SCHEMA_VERSION,
    knowledgeBaseVersion,
    outputSchema: soilRestorationLlmOutputSchema,
    guardrailValidator: (output) => validateSoilRestorationGuardrails(output, contextPayload),
    responseFormat: SOIL_RESTORATION_RESPONSE_FORMAT,
    fetchImpl,
    configOverride
  });
}
