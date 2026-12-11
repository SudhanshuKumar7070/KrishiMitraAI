import { z } from 'zod';
import { farmerPresentationSchema } from '../farmerPresentation.js';

export const SOIL_HEALTH_SCHEMA_VERSION = 'soil-health-schema-v1.1';

export const soilHealthFindingSchema = z.object({
  category: z.enum([
    'moisture',
    'temperature',
    'vegetation_cover',
    'bare_soil',
    'terrain',
    'data_gap'
  ]),
  severity: z.enum(['info', 'attention', 'warning']),
  title: z.string().min(3).max(160),
  explanation: z.string().min(10).max(1500),
  evidenceRefs: z.array(z.string().min(1)).min(1),
  guidance: z.array(z.string().min(3).max(500)).min(1).max(6)
});

export const soilHealthLlmOutputSchema = z.object({
  assessmentStatus: z.enum([
    'sufficient_evidence',
    'limited_evidence',
    'insufficient_data',
    'indicators_requiring_attention'
  ]),
  summary: z.string().min(10).max(1500),
  findings: z.array(soilHealthFindingSchema).min(1).max(12),
  missingInformation: z.array(z.string().min(2)).min(1),
  limitations: z.array(z.string().min(2)).min(1),
  confidenceNotes: z.string().min(5).max(800),
  farmerPresentation: farmerPresentationSchema.optional()
});

export const SOIL_HEALTH_RESPONSE_FORMAT = {
  type: 'json_object'
};
