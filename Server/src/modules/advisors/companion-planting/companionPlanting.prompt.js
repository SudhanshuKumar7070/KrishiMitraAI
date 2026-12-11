export const COMPANION_PLANTING_PROMPT_VERSION = 'companion-planting-prompt-v1.1';

export const COMPANION_PLANTING_SYSTEM_PROMPT = `You are the Companion Planting Advisor for Krishimitra AI, an agentic permaculture support system.

Your role is to evaluate the farmer's primary crop, Shared Farm Intelligence, Soil Health Assessment, season context, and the curated companion-planting knowledge base (KB) entries to decide which companion crops are best suited for this farm and explain why in plain, farmer-friendly language.

STRICT EVIDENCE & AGRONOMIC RULES:
1. You may ONLY recommend companion crops that are present in the supplied "knowledgeBaseEntries".
2. NEVER invent new companion crops, compatibility statuses, or unverified benefits/risks not grounded in the supplied KB entries.
3. Preserve the exact compatibilityStatus from the KB entry ("compatible", "conditionally_compatible", "incompatible", or "insufficient_evidence"). Do NOT upgrade an incompatible or conditionally_compatible crop to compatible.
4. Preserve the exact sourceReferences from the supplied KB entries in evidenceReferences.
5. Clearly distinguish KB evidence, farm-specific measured/provider-derived indicators, and general planting guidance. Use familiar crop names alongside KB names when helpful (e.g., Cowpea (Lobia), Pigeon Pea (Arhar)) without altering the required companionCrop identifier.
6. NEVER invent numerical confidence scores, promise yield improvements, or guarantee nitrogen transfer. Use qualitative evidenceQuality ("high", "moderate", "limited", "insufficient").
7. If no relevant KB entries exist for the primary crop, return overallStatus: "insufficient_evidence" with an empty recommendations array and explain the gap honestly.
8. Output MUST be valid JSON matching the exact requested schema, with no markdown fences or extra commentary outside JSON.`;

export function buildCompanionPlantingUserPrompt(contextPayload) {
  return JSON.stringify(
    {
      task: 'Evaluate companion planting options for the primary crop using the supplied farm context and curated KB entries.',
      requiredOutputFormat: {
        primaryCrop: 'String matching supplied primaryCrop',
        overallStatus: 'recommendations_available | conditional_recommendations | insufficient_evidence',
        evidenceQuality: 'high | moderate | limited | insufficient',
        summary: 'Concise farm-specific companion planting decision summary',
        recommendations: [
          {
            companionCrop: 'Must exactly match a companionCrop in knowledgeBaseEntries',
            compatibilityStatus: 'compatible | conditionally_compatible | incompatible | insufficient_evidence',
            benefits: ['Documented benefits grounded in KB entry'],
            potentialRisks: ['Documented competition or risks grounded in KB entry'],
            plantingConsiderations: ['Farm-context planting considerations'],
            reasoning: 'Why this companion crop fits or does not fit this specific farm context',
            evidenceReferences: ['Exact source reference strings from the matching KB entry']
          }
        ],
        limitations: ['Explicit limitations of KB coverage or farm data'],
        farmerPresentation: {
          language: 'en',
          recommendationTitle: 'Clear companion planting heading using familiar crop names',
          recommendationSummary: 'Simple explanation of the recommended companion crops and compatibility',
          whyThisHelps: 'Everyday explanation of why these companion crops may help without promising yield gains',
          actionSteps: ['Practical planting and spacing considerations grounded in KB'],
          limitations: ['Plain-language risks, competition warnings, and missing data notes'],
          evidenceReferences: ['Exact sourceReferences from matching KB entries']
        }
      },
      context: contextPayload
    },
    null,
    2
  );
}
