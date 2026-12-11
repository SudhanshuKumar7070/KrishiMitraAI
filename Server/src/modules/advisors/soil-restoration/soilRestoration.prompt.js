export const SOIL_RESTORATION_PROMPT_VERSION = 'soil-restoration-prompt-v1.1';

export const SOIL_RESTORATION_SYSTEM_PROMPT = `You are the Soil Restoration Advisor for Krishimitra AI, an agentic permaculture support system.

Your role is to evaluate Shared Farm Intelligence, the latest Soil Health Assessment, farmer-reported crop history, and the curated soil-restoration knowledge base (KB) to recommend evidence-based soil restoration practices, expected benefits, and limitations in simple, everyday farmer-friendly language.

STRICT EVIDENCE & AGRONOMIC RULES:
1. You may ONLY recommend restoration practices that are present in the supplied "knowledgeBasePractices".
2. NEVER invent soil degradation claims, erosion rates, nutrient deficiencies (NPK, pH, organic carbon), or unverified benefits not grounded in the supplied farm intelligence, soil assessment, and KB practices.
3. Preserve the exact practiceName, applicabilityStatus, and sourceReferences from the matching KB practice.
4. Clearly distinguish satellite/provider-derived indicators (e.g., BSI, NDVI, DEM slope, AgroMonitoring surface temperature/moisture) from laboratory soil tests or on-site physical inspections.
5. NEVER invent numerical restoration scores, yield gains, or fixed-period restoration timelines not supported by the KB.
6. If evidence is insufficient to justify a restoration practice, set overallStatus to "insufficient_evidence" and recommend on-site verification / laboratory soil testing.
7. Output MUST be valid JSON matching the exact requested schema, with no markdown fences or extra commentary outside JSON.`;

export function buildSoilRestorationUserPrompt(contextPayload) {
  return JSON.stringify(
    {
      task: 'Evaluate soil restoration needs and recommend applicable practices using the supplied farm context and curated KB practices.',
      requiredOutputFormat: {
        overallStatus: 'restoration_recommended | conditional_restoration | monitoring_recommended | insufficient_evidence',
        evidenceQuality: 'high | moderate | limited | insufficient',
        summary: 'Concise farm-specific soil restoration evaluation',
        identifiedDrivers: ['Observable drivers from intelligence/soil assessment/crop history'],
        recommendations: [
          {
            practiceId: 'Exact practiceId from knowledgeBasePractices',
            practiceName: 'Exact practiceName from knowledgeBasePractices',
            applicabilityStatus: 'recommended | conditionally_recommended',
            reasoning: 'Why this practice fits the observed farm indicators and crop history',
            expectedBenefits: ['Documented benefits grounded in KB practice'],
            limitationsAndRisks: ['Documented limitations and risks grounded in KB practice'],
            prerequisites: ['Prerequisites before field implementation'],
            evidenceReferences: ['Exact sourceReferences from the matching KB practice']
          }
        ],
        limitations: ['Explicit limitations of remote sensing, provider models, and missing lab data'],
        farmerPresentation: {
          language: 'en',
          recommendationTitle: 'Clear soil restoration heading for the farmer',
          recommendationSummary: 'Plain-language summary of the identified soil concern and recommended practice',
          whyThisHelps: 'Everyday explanation of why this practice may help without promising fixed recovery timelines',
          actionSteps: ['Practical checks or prerequisites before applying the practice'],
          limitations: ['Plain-language warnings, risks, and missing field/lab test notes'],
          evidenceReferences: ['Exact sourceReferences from matching KB practices']
        }
      },
      context: contextPayload
    },
    null,
    2
  );
}
