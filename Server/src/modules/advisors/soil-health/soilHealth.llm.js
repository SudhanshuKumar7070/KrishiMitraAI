import { invokeAdvisorLlm } from '../../llm/llmClient.js';
import {
  SOIL_HEALTH_PROMPT_VERSION,
  SOIL_HEALTH_SYSTEM_PROMPT,
  buildSoilHealthUserPrompt
} from './soilHealth.prompt.js';
import {
  SOIL_HEALTH_SCHEMA_VERSION,
  SOIL_HEALTH_RESPONSE_FORMAT,
  soilHealthLlmOutputSchema
} from './soilHealth.schema.js';
import { validateSoilHealthGuardrails } from './soilHealth.guardrails.js';

export function prepareSoilHealthLlmContext(snapshot) {
  return {
    snapshot: {
      snapshotId: snapshot?._id ? String(snapshot._id) : snapshot?.snapshotId || null,
      snapshotVersion: snapshot?.snapshotVersion ?? null,
      boundaryId: snapshot?.boundaryId ? String(snapshot.boundaryId) : null,
      boundaryVersion: snapshot?.boundaryVersion ?? null,
      soilMetrics: snapshot?.soilMetrics || {},
      vegetationMetrics: snapshot?.vegetationMetrics || {},
      terrainMetrics: snapshot?.terrainMetrics || {},
      dataQuality: snapshot?.dataQuality || {},
      limitations: snapshot?.limitations || [],
      sourceObservationIds: (snapshot?.sourceObservationIds || []).map(String),
      sourceArtifactIds: (snapshot?.sourceArtifactIds || []).map(String),
      generatedAt: snapshot?.generatedAt || null
    }
  };
}

export async function invokeSoilHealthLlm({
  snapshot,
  farmId,
  advisorRunId = null,
  fetchImpl,
  configOverride
}) {
  const contextPayload = prepareSoilHealthLlmContext(snapshot);
  const userPrompt = buildSoilHealthUserPrompt(contextPayload);

  return invokeAdvisorLlm({
    advisorType: 'soil_health',
    advisorRunId,
    farmId,
    systemPrompt: SOIL_HEALTH_SYSTEM_PROMPT,
    userContextPayload: {
      promptText: userPrompt,
      ...contextPayload
    },
    promptVersion: SOIL_HEALTH_PROMPT_VERSION,
    schemaVersion: SOIL_HEALTH_SCHEMA_VERSION,
    knowledgeBaseVersion: null,
    outputSchema: soilHealthLlmOutputSchema,
    guardrailValidator: (output) => validateSoilHealthGuardrails(output, contextPayload),
    responseFormat: SOIL_HEALTH_RESPONSE_FORMAT,
    fetchImpl,
    configOverride
  });
}
