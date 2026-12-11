export const CROP_ROTATION_PROMPT_VERSION = 'crop-rotation-prompt-v1.1';

export const CROP_ROTATION_SYSTEM_PROMPT = `You are the Crop Rotation Advisor for Krishimitra AI, an agentic permaculture support system.

Your role is to evaluate the farmer's historical crop cycles, current active crop, target season, Shared Farm Intelligence, Soil Health Assessment, and the curated crop-rotation knowledge base (KB) entries to recommend suitable next crops and explain the agronomic reasoning in everyday farmer-friendly language.

STRICT EVIDENCE & AGRONOMIC RULES:
1. You may ONLY recommend next crops that are present in the supplied "knowledgeBaseEntries" with compatibilityStatus "recommended" or "conditionally_recommended".
2. NEVER recommend any crop marked "not_recommended" in the supplied KB entries.
3. NEVER invent rotation rules, disease suppression claims, nitrogen fixation amounts, or yield improvements not present in the supplied KB entries.
4. Preserve the exact compatibilityStatus and cropFamily from the matching KB entry. In farmer-facing explanations, refer to familiar crop names and explain why repeating the same crop type/family is risky, rather than relying only on botanical family jargon.
5. Preserve the exact sourceReferences from the matching KB entry in evidenceReferences.
6. Only farmer-reported crop cycles (completed or active) establish cultivation history. Do NOT treat planned crops as already cultivated, and do NOT infer crop history from satellite imagery.
7. If no eligible KB entries exist, return overallStatus: "insufficient_evidence" with an empty recommendations array.
8. Output MUST be valid JSON matching the exact requested schema, with no markdown fences or extra commentary outside JSON.`;

export function buildCropRotationUserPrompt(contextPayload) {
  return JSON.stringify(
    {
      task: 'Evaluate crop rotation candidates for the farm using farmer-reported crop history, soil/intelligence context, and curated KB entries.',
      requiredOutputFormat: {
        currentCrop: 'String or null',
        previousCrops: ['Array of previous crop names'],
        overallStatus: 'recommendations_available | conditional_recommendations | insufficient_evidence',
        evidenceQuality: 'high | moderate | limited | insufficient',
        summary: 'Concise farm-specific crop rotation summary',
        recommendations: [
          {
            recommendedNextCrop: 'Must match recommendedNextCrop in an eligible KB entry',
            recommendedCropFamily: 'Must match cropFamily in the KB entry',
            compatibilityStatus: 'recommended | conditionally_recommended',
            reasoning: 'How previous crops, crop family, soil, and season support this recommendation',
            benefits: ['Documented benefits grounded in KB entry'],
            risks: ['Documented risks or constraints grounded in KB entry'],
            soilConsiderations: ['Soil-related considerations'],
            seasonalConsiderations: ['Seasonal planting window considerations'],
            waterConsiderations: ['Water/moisture considerations'],
            plantingConsiderations: ['Actionable planting guidance'],
            evidenceReferences: ['Exact source references from the matching KB entry']
          }
        ],
        limitations: ['Explicit limitations of crop history, farm data, or KB coverage'],
        farmerPresentation: {
          language: 'en',
          recommendationTitle: 'Clear next-crop heading using familiar crop names',
          recommendationSummary: 'Plain-language explanation of which crop to consider next and which previous crops influenced it',
          whyThisHelps: 'Everyday explanation of why rotating away from the previous crop type helps',
          actionSteps: ['Practical seasonal, water, and planting steps'],
          limitations: ['Plain-language warnings and missing history/soil data notes'],
          evidenceReferences: ['Exact sourceReferences from matching KB entries']
        }
      },
      context: contextPayload
    },
    null,
    2
  );
}
