import { z } from 'zod';
import { farmerPresentationSchema } from '../farmerPresentation.js';

export const COMPANION_PLANTING_SCHEMA_VERSION = 'companion-planting-schema-v1.1';

export const companionRecommendationItemSchema = z.object({
  companionCrop: z.string().min(2).max(120),
  compatibilityStatus: z.enum([
    'compatible',
    'conditionally_compatible',
    'incompatible',
    'insufficient_evidence'
  ]),
  benefits: z.array(z.string().min(2).max(500)).default([]),
  potentialRisks: z.array(z.string().min(2).max(500)).default([]),
  plantingConsiderations: z.array(z.string().min(2).max(500)).min(1),
  reasoning: z.string().min(10).max(1500),
  evidenceReferences: z.array(z.string().min(2)).min(1)
});

export const companionPlantingLlmOutputSchema = z.object({
  primaryCrop: z.string().min(2).max(120),
  overallStatus: z.enum([
    'recommendations_available',
    'conditional_recommendations',
    'insufficient_evidence'
  ]),
  evidenceQuality: z.enum(['high', 'moderate', 'limited', 'insufficient']),
  summary: z.string().min(10).max(1500),
  recommendations: z.array(companionRecommendationItemSchema).max(12),
  limitations: z.array(z.string().min(2)).min(1),
  farmerPresentation: farmerPresentationSchema.optional()
});

export const COMPANION_PLANTING_RESPONSE_FORMAT = {
  type: 'json_object'
};
