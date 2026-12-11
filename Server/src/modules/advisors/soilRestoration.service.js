import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import env from '../../config/env.js';
import { FarmIntelligenceSnapshot } from '../intelligence/farmIntelligenceSnapshot.model.js';
import { FarmBaseline } from '../baselines/farmBaseline.model.js';
import { FarmCropCycle } from '../crop-cycles/farmCropCycle.model.js';
import { verifyFarmOwnership } from '../farms/farm.service.js';
import { AdvisorRecommendation } from './advisorRecommendation.model.js';
import { AdvisorRun } from './advisorRun.model.js';
import ApiError from '../../utils/ApiError.js';
import { invokeSoilRestorationLlm } from './soil-restoration/soilRestoration.llm.js';
import { SOIL_RESTORATION_PROMPT_VERSION } from './soil-restoration/soilRestoration.prompt.js';
import { SOIL_RESTORATION_SCHEMA_VERSION } from './soil-restoration/soilRestoration.schema.js';
import {
  buildSoilRestorationFarmerPresentation,
  mergeFarmerPresentation,
} from './farmerPresentation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const KB_PATH = path.resolve(__dirname, './knowledge/soilRestoration.kb.json');
const RESTORATION_KB = JSON.parse(fs.readFileSync(KB_PATH, 'utf-8'));

export const SOIL_RESTORATION_DETERMINISTIC_VERSION = 'soil-restoration-kb-deterministic-v1';

const inFlightRestorationRuns = new Map();

function buildCropHistorySignature(cycles = []) {
  return cycles
    .map((c) => `${c._id}:${c.cropName}:${c.cropFamily || ''}:${c.status}:${c.season || ''}`)
    .sort()
    .join('|');
}

export function computeSoilRestorationDependencyHash({
  boundaryId,
  boundaryVersion,
  snapshotId,
  snapshotVersion,
  soilBaselineId,
  soilBaselineVersion,
  cropHistorySignature,
  focusArea,
  knowledgeBaseVersion,
  promptVersion,
  schemaVersion,
  llmActive,
}) {
  const payload = JSON.stringify({
    boundaryId: String(boundaryId),
    boundaryVersion,
    snapshotId: String(snapshotId),
    snapshotVersion,
    soilBaselineId: String(soilBaselineId),
    soilBaselineVersion,
    cropHistorySignature,
    focusArea: focusArea || null,
    knowledgeBaseVersion,
    promptVersion: llmActive ? promptVersion : null,
    schemaVersion: llmActive ? schemaVersion : null,
    llmActive: Boolean(llmActive),
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function selectRelevantPracticesDeterministically(snapshot, soilBaseline, cropHistory) {
  const practices = RESTORATION_KB.practices || [];
  const veg = snapshot?.vegetationMetrics || {};
  const soil = snapshot?.soilMetrics || {};
  const terrain = snapshot?.terrainMetrics || {};

  const detectedDrivers = [];
  const bsiMean = veg.bsi?.mean ?? veg.BSI?.mean ?? null;
  const ndviMean = veg.ndvi?.mean ?? veg.NDVI?.mean ?? null;
  const slopeMean = terrain.slope?.mean ?? terrain.slopeDegrees?.mean ?? null;
  const moistureVal = soil.moisture?.value ?? null;

  if (bsiMean !== null && bsiMean > 0.1) detectedDrivers.push('high_bare_soil_exposure');
  if (ndviMean !== null && ndviMean < 0.25) detectedDrivers.push('low_vegetation_cover');
  if (slopeMean !== null && slopeMean >= 5) detectedDrivers.push('moderate_or_steep_slope');
  if (moistureVal !== null && moistureVal < 0.15) detectedDrivers.push('low_surface_moisture');

  const repeatedCereal = cropHistory.filter(
    (c) => String(c.cropFamily || '').toLowerCase() === 'poaceae' && ['active', 'harvested'].includes(c.status)
  ).length >= 2;
  if (repeatedCereal) detectedDrivers.push('repeated_cereal_cropping');

  const matched = practices.filter((p) => {
    if (detectedDrivers.length === 0) return p.applicabilityStatus === 'recommended';
    return (p.targetConditions || []).some((cond) => detectedDrivers.includes(cond));
  });

  const selected = matched.length > 0 ? matched : practices.slice(0, 2);

  return {
    overallStatus: detectedDrivers.length > 0 ? 'restoration_recommended' : 'monitoring_recommended',
    evidenceQuality: snapshot?.dataQuality?.status === 'complete' ? 'moderate' : 'limited',
    summary:
      detectedDrivers.length > 0
        ? `Identified restoration drivers (${detectedDrivers.join(', ')}) from current farm intelligence and crop history.`
        : 'No acute degradation drivers detected; preventive surface protection practices are listed for consideration.',
    identifiedDrivers: detectedDrivers,
    recommendations: selected.map((p) => ({
      practiceId: p.practiceId,
      practiceName: p.practiceName,
      applicabilityStatus: p.applicabilityStatus,
      reasoning: `Matches farm context based on KB practice "${p.practiceName}" (${p.targetConditions.join(', ')}).`,
      expectedBenefits: p.documentedBenefits,
      limitationsAndRisks: p.limitationsAndRisks,
      prerequisites: p.prerequisites,
      evidenceReferences: p.sourceReferences,
    })),
    limitations: [
      ...(snapshot?.limitations || []),
      ...(soilBaseline?.limitations || []),
      'Remote sensing and provider-modelled metrics do not substitute for on-site physical inspection or laboratory soil testing.',
    ],
  };
}

export async function generateSoilRestorationRecommendations({
  farmId,
  ownerId,
  focusArea = null,
  forceRefresh = false,
  llmInvoker = null,
  fetchImpl = null,
  llmConfigOverride = null,
}) {
  const farm = await verifyFarmOwnership(farmId, ownerId);

  if (!farm.currentBoundaryId) {
    throw new ApiError(
      400,
      'Farm must have a confirmed current boundary before generating soil restoration recommendations',
      'CONFIRMED_BOUNDARY_REQUIRED'
    );
  }

  const snapshot = await FarmIntelligenceSnapshot.findOne({
    farmId: farm._id,
    boundaryId: farm.currentBoundaryId,
  }).sort({ snapshotVersion: -1 });

  if (!snapshot) {
    throw new ApiError(
      409,
      'Farm Intelligence Snapshot is required before generating soil restoration recommendations',
      'INTELLIGENCE_SNAPSHOT_REQUIRED'
    );
  }

  const soilBaseline = await FarmBaseline.findOne({
    farmId: farm._id,
    boundaryId: snapshot.boundaryId,
    boundaryVersion: snapshot.boundaryVersion,
    status: 'completed',
  }).sort({ version: -1, createdAt: -1 });

  if (!soilBaseline) {
    throw new ApiError(
      409,
      'Soil Health Assessment is required before generating soil restoration recommendations',
      'SOIL_HEALTH_ASSESSMENT_REQUIRED'
    );
  }

  const cropHistory = await FarmCropCycle.find({
    farmId: farm._id,
    boundaryId: farm.currentBoundaryId,
  }).sort({ plantingDate: -1 });

  const hasAnyProviderKey =
    (env.llm?.enabled && env.llm?.apiKey) ||
    (env.llm?.gemini?.enabled && env.llm?.gemini?.apiKey);

  const envLlmReady =
    hasAnyProviderKey &&
    (env.nodeEnv !== 'test' || process.env.OPENROUTER_LIVE_TEST === 'true');

  const llmActive = Boolean(
    llmInvoker || fetchImpl || llmConfigOverride || envLlmReady
  );

  const dependencyHash = computeSoilRestorationDependencyHash({
    boundaryId: snapshot.boundaryId,
    boundaryVersion: snapshot.boundaryVersion,
    snapshotId: snapshot._id,
    snapshotVersion: snapshot.snapshotVersion,
    soilBaselineId: soilBaseline._id,
    soilBaselineVersion: soilBaseline.version || 1,
    cropHistorySignature: buildCropHistorySignature(cropHistory),
    focusArea,
    knowledgeBaseVersion: RESTORATION_KB.knowledgeBaseVersion,
    promptVersion: SOIL_RESTORATION_PROMPT_VERSION,
    schemaVersion: SOIL_RESTORATION_SCHEMA_VERSION,
    llmActive,
  });

  if (!forceRefresh) {
    const cached = await AdvisorRecommendation.findOne({
      farmId: farm._id,
      advisorType: 'soil_restoration',
      dependencyHash,
      validityStatus: 'valid',
    }).sort({ version: -1 });

    if (cached) {
      return { cached: true, recommendation: cached };
    }
  }

  const inFlightKey = `${farm._id}:${dependencyHash}:${forceRefresh ? 'refresh' : 'cache'}`;
  if (inFlightRestorationRuns.has(inFlightKey)) {
    return inFlightRestorationRuns.get(inFlightKey);
  }

  const runPromise = (async () => {
    const advisorRun = await AdvisorRun.create({
      farmId: farm._id,
      advisorType: 'soil_restoration',
      snapshotId: snapshot._id,
      dependencyHash,
      status: 'RUNNING',
      startedAt: new Date(),
    });

    try {
      let structuredResult;
      let modelVersion = SOIL_RESTORATION_DETERMINISTIC_VERSION;
      let llmTelemetry = null;

      if (llmActive) {
        const invokeFn = llmInvoker || invokeSoilRestorationLlm;
        const llmResponse = await invokeFn({
          snapshot,
          soilBaseline,
          cropHistory,
          focusArea,
          kbPractices: RESTORATION_KB.practices || [],
          knowledgeBaseVersion: RESTORATION_KB.knowledgeBaseVersion,
          farmId: String(farm._id),
          advisorRunId: String(advisorRun._id),
          fetchImpl,
          configOverride: llmConfigOverride,
        });
        structuredResult = llmResponse.output;
        llmTelemetry = llmResponse.telemetry;
        modelVersion = llmTelemetry?.actualModel || llmTelemetry?.configuredModel || 'openrouter/free';
      } else {
        structuredResult = selectRelevantPracticesDeterministically(snapshot, soilBaseline, cropHistory);
      }

      const farmerPresentation = mergeFarmerPresentation(
        structuredResult?.farmerPresentation,
        buildSoilRestorationFarmerPresentation({ result: structuredResult, snapshot })
      );

      const latestExisting = await AdvisorRecommendation.findOne({
        farmId: farm._id,
        advisorType: 'soil_restoration',
      }).sort({ version: -1 });

      const nextVersion = latestExisting ? latestExisting.version + 1 : 1;

      await AdvisorRecommendation.updateMany(
        {
          farmId: farm._id,
          advisorType: 'soil_restoration',
          validityStatus: 'valid',
        },
        { $set: { validityStatus: 'superseded' } }
      );

      const recStatus =
        structuredResult.overallStatus === 'insufficient_evidence'
          ? 'insufficient_evidence'
          : 'completed';

      const recommendation = await AdvisorRecommendation.create({
        farmId: farm._id,
        boundaryId: snapshot.boundaryId,
        boundaryVersion: snapshot.boundaryVersion,
        intelligenceSnapshotId: snapshot._id,
        intelligenceSnapshotVersion: snapshot.snapshotVersion,
        soilBaselineId: soilBaseline._id,
        soilBaselineVersion: soilBaseline.version || 1,
        advisorType: 'soil_restoration',
        version: nextVersion,
        inputContext: {
          focusArea,
          cropHistoryCount: cropHistory.length,
        },
        knowledgeBaseVersion: RESTORATION_KB.knowledgeBaseVersion,
        modelVersion,
        dependencyHash,
        status: recStatus,
        validityStatus: 'valid',
        result: {
          ...structuredResult,
          farmerPresentation,
          provenance: {
            advisorRunId: String(advisorRun._id),
            promptVersion: llmActive ? SOIL_RESTORATION_PROMPT_VERSION : null,
            schemaVersion: llmActive ? SOIL_RESTORATION_SCHEMA_VERSION : null,
            knowledgeBaseVersion: RESTORATION_KB.knowledgeBaseVersion,
            modelVersion,
            llmTelemetry,
          },
        },
        generatedAt: new Date(),
      });

      advisorRun.status = 'COMPLETED';
      advisorRun.completedAt = new Date();
      await advisorRun.save();

      return { cached: false, recommendation };
    } catch (err) {
      advisorRun.status = 'FAILED';
      advisorRun.error = err.message;
      advisorRun.completedAt = new Date();
      await advisorRun.save();
      throw err;
    }
  })();

  inFlightRestorationRuns.set(inFlightKey, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlightRestorationRuns.delete(inFlightKey);
  }
}

export async function getLatestSoilRestorationRecommendation(farmId, ownerId) {
  const farm = await verifyFarmOwnership(farmId, ownerId);

  const latest = await AdvisorRecommendation.findOne({
    farmId: farm._id,
    advisorType: 'soil_restoration',
  }).sort({ version: -1 });

  if (!latest) {
    throw new ApiError(404, 'No soil restoration recommendation found for this farm', 'RECOMMENDATION_NOT_FOUND');
  }

  const isCurrentBoundary =
    farm.currentBoundaryId &&
    String(latest.boundaryId) === String(farm.currentBoundaryId);

  if (!isCurrentBoundary || latest.validityStatus !== 'valid') {
    return {
      recommendation: latest,
      isCurrent: false,
      regenerationRequired: true,
    };
  }

  return {
    recommendation: latest,
    isCurrent: true,
    regenerationRequired: false,
  };
}

export async function listSoilRestorationRecommendations(farmId, ownerId) {
  const farm = await verifyFarmOwnership(farmId, ownerId);
  return AdvisorRecommendation.find({
    farmId: farm._id,
    advisorType: 'soil_restoration',
  }).sort({ version: -1 });
}
