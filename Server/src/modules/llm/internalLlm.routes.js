import express from 'express';
import { z } from 'zod';
import asyncHandler from '../../utils/asyncHandler.js';
import validate from '../../middlewares/validate.middleware.js';
import { requireInternalLlmAccess } from '../../middlewares/internalOnly.middleware.js';
import { invokeSoilHealthLlm } from '../advisors/soil-health/soilHealth.llm.js';
import { invokeCompanionPlantingLlm } from '../advisors/companion-planting/companionPlanting.llm.js';
import { invokeCropRotationLlm } from '../advisors/crop-rotation/cropRotation.llm.js';
import { invokeSoilRestorationLlm } from '../advisors/soil-restoration/soilRestoration.llm.js';

const router = express.Router();

router.use(requireInternalLlmAccess);

const soilHealthRequestSchema = {
  body: z.object({
    farmId: z.string().min(1),
    advisorRunId: z.string().nullable().optional(),
    snapshot: z.record(z.any()),
  }),
};

const companionPlantingRequestSchema = {
  body: z.object({
    farmId: z.string().min(1),
    advisorRunId: z.string().nullable().optional(),
    primaryCrop: z.string().min(1),
    cropFamily: z.string().nullable().optional(),
    season: z.string().nullable().optional(),
    snapshot: z.record(z.any()).nullable().optional(),
    soilBaseline: z.record(z.any()).nullable().optional(),
    kbEntries: z.array(z.record(z.any())).default([]),
    knowledgeBaseVersion: z.string().nullable().optional(),
  }),
};

const cropRotationRequestSchema = {
  body: z.object({
    farmId: z.string().min(1),
    advisorRunId: z.string().nullable().optional(),
    currentCrop: z.string().nullable().optional(),
    previousCrops: z.array(z.string()).default([]),
    cropHistory: z.array(z.record(z.any())).default([]),
    season: z.string().nullable().optional(),
    snapshot: z.record(z.any()).nullable().optional(),
    soilBaseline: z.record(z.any()).nullable().optional(),
    kbEntries: z.array(z.record(z.any())).default([]),
    knowledgeBaseVersion: z.string().nullable().optional(),
  }),
};

const soilRestorationRequestSchema = {
  body: z.object({
    farmId: z.string().min(1),
    advisorRunId: z.string().nullable().optional(),
    focusArea: z.string().nullable().optional(),
    snapshot: z.record(z.any()).nullable().optional(),
    soilBaseline: z.record(z.any()).nullable().optional(),
    cropHistory: z.array(z.record(z.any())).default([]),
    kbPractices: z.array(z.record(z.any())).default([]),
    knowledgeBaseVersion: z.string().nullable().optional(),
  }),
};

router.post(
  '/soil-health',
  validate(soilHealthRequestSchema),
  asyncHandler(async (req, res) => {
    const result = await invokeSoilHealthLlm(req.body);
    res.status(200).json({
      success: true,
      data: result.output,
      telemetry: result.telemetry,
    });
  })
);

router.post(
  '/companion-planting',
  validate(companionPlantingRequestSchema),
  asyncHandler(async (req, res) => {
    const result = await invokeCompanionPlantingLlm(req.body);
    res.status(200).json({
      success: true,
      data: result.output,
      telemetry: result.telemetry,
    });
  })
);

router.post(
  '/crop-rotation',
  validate(cropRotationRequestSchema),
  asyncHandler(async (req, res) => {
    const result = await invokeCropRotationLlm(req.body);
    res.status(200).json({
      success: true,
      data: result.output,
      telemetry: result.telemetry,
    });
  })
);

router.post(
  '/soil-restoration',
  validate(soilRestorationRequestSchema),
  asyncHandler(async (req, res) => {
    const result = await invokeSoilRestorationLlm(req.body);
    res.status(200).json({
      success: true,
      data: result.output,
      telemetry: result.telemetry,
    });
  })
);

export default router;
