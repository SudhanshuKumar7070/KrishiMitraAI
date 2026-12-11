import { z } from 'zod';
import { farmerPresentationSchema } from '../farmerPresentation.js';

export const SOIL_RESTORATION_SCHEMA_VERSION = 'soil-restoration-schema-v1.1';

export const soilRestorationRecommendationItemSchema = z.object({
  practiceId: z.string().min(2).max(100),
  practiceName: z.string().min(2).max(160),
  applicabilityStatus: z.enum(['recommended', 'conditionally_recommended']),
  reasoning: z.string().min(10).max(1500),
  expectedBenefits: z.array(z.string().min(2).max(500)).min(1),
  limitationsAndRisks: z.array(z.string().min(2).max(500)).min(1),
  prerequisites: z.array(z.string().min(2).max(500)).default([]),
  evidenceReferences: z.array(z.string().min(2)).min(1)
});

export const soilRestorationLlmOutputSchema = z.object({
  overallStatus: z.enum([
    'restoration_recommended',
    'conditional_restoration',
    'monitoring_recommended',
    'insufficient_evidence'
  ]),
  evidenceQuality: z.enum(['high', 'moderate', 'limited', 'insufficient']),
  summary: z.string().min(10).max(1500),
  identifiedDrivers: z.array(z.string().min(2).max(300)).default([]),
  recommendations: z.array(soilRestorationRecommendationItemSchema).max(10),
  limitations: z.array(z.string().min(2)).min(1),
  farmerPresentation: farmerPresentationSchema.optional()
});

export const SOIL_RESTORATION_RESPONSE_FORMAT = {
  type: 'json_object'
};
