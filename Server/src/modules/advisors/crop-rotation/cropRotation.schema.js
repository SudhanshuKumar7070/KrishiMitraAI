import { z } from 'zod';
import { farmerPresentationSchema } from '../farmerPresentation.js';

export const CROP_ROTATION_SCHEMA_VERSION = 'crop-rotation-schema-v1.1';

export const cropRotationRecommendationItemSchema = z.object({
  recommendedNextCrop: z.string().min(2).max(120),
  recommendedCropFamily: z.string().min(2).max(120),
  compatibilityStatus: z.enum(['recommended', 'conditionally_recommended']),
  reasoning: z.string().min(10).max(1500),
  benefits: z.array(z.string().min(2).max(500)).default([]),
  risks: z.array(z.string().min(2).max(500)).default([]),
  soilConsiderations: z.array(z.string().min(2).max(500)).default([]),
  seasonalConsiderations: z.array(z.string().min(2).max(500)).default([]),
  waterConsiderations: z.array(z.string().min(2).max(500)).default([]),
  plantingConsiderations: z.array(z.string().min(2).max(500)).min(1),
  evidenceReferences: z.array(z.string().min(2)).min(1)
});

export const cropRotationLlmOutputSchema = z.object({
  currentCrop: z.string().nullable(),
  previousCrops: z.array(z.string()).default([]),
  overallStatus: z.enum([
    'recommendations_available',
    'conditional_recommendations',
    'insufficient_evidence'
  ]),
  evidenceQuality: z.enum(['high', 'moderate', 'limited', 'insufficient']),
  summary: z.string().min(10).max(1500),
  recommendations: z.array(cropRotationRecommendationItemSchema).max(10),
  limitations: z.array(z.string().min(2)).min(1),
  farmerPresentation: farmerPresentationSchema.optional()
});

export const CROP_ROTATION_RESPONSE_FORMAT = {
  type: 'json_object'
};
