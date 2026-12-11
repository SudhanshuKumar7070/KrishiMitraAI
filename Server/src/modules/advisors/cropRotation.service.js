import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { FarmIntelligenceSnapshot } from '../intelligence/farmIntelligenceSnapshot.model.js';
import { FarmBaseline } from '../baselines/farmBaseline.model.js';
import { FarmCropCycle } from '../crop-cycles/farmCropCycle.model.js';
import { verifyFarmOwnership } from '../farms/farm.service.js';
import { AdvisorRecommendation } from './advisorRecommendation.model.js';
import { AdvisorRun } from './advisorRun.model.js';
import env from '../../config/env.js';
import ApiError from '../../utils/ApiError.js';
import { invokeCropRotationLlm } from './crop-rotation/cropRotation.llm.js';
import { CROP_ROTATION_PROMPT_VERSION } from './crop-rotation/cropRotation.prompt.js';
import { CROP_ROTATION_SCHEMA_VERSION } from './crop-rotation/cropRotation.schema.js';
import {
  farmerPresentationSchema,
  buildCropRotationFarmerPresentation,
  mergeFarmerPresentation,
} from './farmerPresentation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const KB_PATH = path.resolve(__dirname, './knowledge/cropRotation.kb.json');
const ROTATION_KB = JSON.parse(fs.readFileSync(KB_PATH, 'utf-8'));

export const CROP_ROTATION_MODEL_VERSION = 'crop-rotation-kb-deterministic-v1';

const rotationItemSchema = z.object({
  recommendedNextCrop: z.string().min(1),
  recommendedCropFamily: z.string().min(1),
  compatibilityStatus: z.enum([
    'recommended',
    'conditionally_recommended',
    'not_recommended',
    'insufficient_evidence',
  ]),
  isDifferentFamily: z.boolean(),
  reasoning: z.string().min(5),
  benefits: z.array(z.string()),
  risks: z.array(z.string()),
  soilConsiderations: z.string(),
  seasonalConsiderations: z.string(),
  waterConsiderations: z.string(),
  plantingConsiderations: z.string(),
  evidenceReferences: z.object({
    knowledgeBaseIds: z.array(z.string()).min(1),
    knowledgeBaseSources: z.array(z.string()).min(1),
    farmDerivedIndicators: z.array(z.string()),
    cropHistoryCycleIds: z.array(z.string()),
  }),
  explanationSource: z.enum(['deterministic_kb', 'ai_assisted_validated']),
  limitations: z.array(z.string()),
});

export const cropRotationOutputSchema = z.object({
  farmId: z.string(),
  boundaryId: z.string(),
  currentCrop: z.string().nullable(),
  previousCrops: z.array(
    z.object({
      cropName: z.string(),
      cropFamily: z.string(),
      status: z.string(),
      plantingDate: z.string(),
    })
  ),
  repeatedCropFamilyDetected: z.boolean(),
  summary: z.string().min(5),
  recommendations: z.array(rotationItemSchema),
  limitations: z.array(z.string()),
  farmerPresentation: farmerPresentationSchema.optional(),
});

const inFlightRotationRuns = new Map();

export function lookupRotationRelationships(previousCrop, targetSeason = '') {
  const normalizedCrop = String(previousCrop || '').trim().toLowerCase();
  if (!normalizedCrop) return [];
  const matches = ROTATION_KB.relationships.filter(
    (rel) => rel.previousCrop.toLowerCase() === normalizedCrop
  );

  if (!targetSeason) return matches;
  const normSeason = targetSeason.trim().toLowerCase();
  return matches.map((rel) => {
    const seasonMatch = (rel.suitableSeasons || []).some((s) =>
      s.toLowerCase().includes(normSeason)
    );
    return { ...rel, _seasonMatched: seasonMatch };
  });
}

export function computeRotationDependencyHash({
  boundaryVersion,
  snapshotVersion,
  soilBaselineVersion,
  soilDependencyHash,
  cropHistorySignature,
  targetSeason,
  knowledgeBaseVersion = ROTATION_KB.knowledgeBaseVersion,
  modelVersion = CROP_ROTATION_MODEL_VERSION,
}) {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        boundaryVersion,
        snapshotVersion,
        soilBaselineVersion,
        soilDependencyHash,
        cropHistorySignature,
        targetSeason: targetSeason || '',
        knowledgeBaseVersion,
        modelVersion,
      })
    )
    .digest('hex');
}

function buildRotationGuidance({
  farm,
  snapshot,
  soilBaseline,
  referenceCropName,
  referenceCropFamily,
  activeCycle,
  completedCycles,
  repeatedFamily,
  targetSeason,
  kbEntries,
}) {
  const limitations = [...(snapshot.limitations || [])];
  if (completedCycles.length === 0) {
    limitations.push(
      'No completed historical crop cycles are recorded; rotation evaluation is based on the current crop context only (farmer-reported).'
    );
  }
  if (!targetSeason) {
    limitations.push(
      'Target season was not provided; seasonal suitability could not be verified and no planting dates were assumed.'
    );
  }
  if (repeatedFamily) {
    limitations.push(
      `Repeated cultivation within family "${referenceCropFamily}" was detected in recent crop cycles.`
    );
  }

  const previousCropsSummary = [
    ...(activeCycle ? [activeCycle] : []),
    ...completedCycles,
  ].map((c) => ({
    cropName: c.cropName,
    cropFamily: c.cropFamily || 'unspecified',
    status: c.status,
    plantingDate: new Date(c.plantingDate).toISOString(),
  }));

  // Rank and return ONLY eligible candidates (exclude not_recommended)
  const eligibleEntries = kbEntries.filter(
    (e) =>
      e.compatibilityStatus === 'recommended' ||
      e.compatibilityStatus === 'conditionally_recommended'
  );
  const notRecommendedEntries = kbEntries.filter(
    (e) => e.compatibilityStatus === 'not_recommended'
  );

  for (const excluded of notRecommendedEntries) {
    limitations.push(
      `Excluded "${excluded.recommendedNextCrop}" (${excluded.recommendedCropFamily}): marked not_recommended (${excluded.explanation})`
    );
  }

  if (eligibleEntries.length === 0) {
    limitations.push(
      kbEntries.length === 0
        ? `No curated rotation entries exist for "${referenceCropName}" in ${ROTATION_KB.knowledgeBaseVersion}.`
        : `No eligible next crops are recommended after "${referenceCropName}" in ${ROTATION_KB.knowledgeBaseVersion}.`
    );
    return {
      farmId: String(farm._id),
      boundaryId: String(snapshot.boundaryId),
      currentCrop: activeCycle?.cropName || referenceCropName || null,
      previousCrops: previousCropsSummary,
      repeatedCropFamilyDetected: repeatedFamily,
      summary: `Insufficient evidence: no eligible crop rotation recommendations after "${referenceCropName}".`,
      recommendations: [],
      limitations: Array.from(new Set(limitations)),
    };
  }

  const rankOrder = {
    recommended: 0,
    conditionally_recommended: 1,
  };
  const sortedEntries = [...eligibleEntries].sort(
    (a, b) => (rankOrder[a.compatibilityStatus] ?? 9) - (rankOrder[b.compatibilityStatus] ?? 9)
  );

  const moistureInd = soilBaseline.metrics?.moistureIndicator || 'unavailable';
  const slopeWatch = soilBaseline.metrics?.slopeErosionWatch === true;

  const recommendations = sortedEntries.map((entry) => {
    const farmIndicators = [];
    let waterNote = entry.waterConsiderations;
    if (moistureInd === 'low') {
      farmIndicators.push('soilBaseline.metrics.moistureIndicator=low');
      waterNote = `${entry.waterConsiderations} (Farm-derived indicator: modelled topsoil moisture is currently low; verify field moisture before sowing.)`;
    } else if (moistureInd === 'unavailable') {
      waterNote = `${entry.waterConsiderations} (Modelled soil moisture unavailable; verify locally.)`;
    } else {
      farmIndicators.push(`soilBaseline.metrics.moistureIndicator=${moistureInd}`);
    }

    let soilNote = entry.soilConsiderations;
    if (slopeWatch) {
      farmIndicators.push('soilBaseline.metrics.slopeErosionWatch=true');
      soilNote = `${entry.soilConsiderations} (Farm-derived indicator: mean DEM slope > 8°; consider contour planting or cover crops.)`;
    }

    let seasonalNote = 'Target season not provided; seasonal suitability unverified.';
    if (targetSeason) {
      seasonalNote = entry._seasonMatched
        ? `Target season "${targetSeason}" aligns with curated season(s): ${entry.suitableSeasons.join(', ')}.`
        : `Target season "${targetSeason}" may not align with curated season(s): ${entry.suitableSeasons.join(', ')}.`;
    }

    const familyText = entry.isDifferentFamily
      ? `Rotates from ${entry.previousCropFamily} to a different family (${entry.recommendedCropFamily}).`
      : `Remains in the same family (${entry.recommendedCropFamily}), which increases rotation risk.`;

    const reasoning = `${entry.explanation} ${familyText}${
      repeatedFamily ? ' Repeated crop family history further favors family diversification.' : ''
    }`;

    return {
      recommendedNextCrop: entry.recommendedNextCrop,
      recommendedCropFamily: entry.recommendedCropFamily,
      compatibilityStatus: entry.compatibilityStatus,
      isDifferentFamily: entry.isDifferentFamily,
      reasoning,
      benefits: entry.benefits,
      risks: entry.risks,
      soilConsiderations: soilNote,
      seasonalConsiderations: seasonalNote,
      waterConsiderations: waterNote,
      plantingConsiderations: entry.plantingConsiderations,
      evidenceReferences: {
        knowledgeBaseIds: [entry.id],
        knowledgeBaseSources: entry.sourceReferences,
        farmDerivedIndicators: farmIndicators,
        cropHistoryCycleIds: [
          ...(activeCycle ? [String(activeCycle._id)] : []),
          ...completedCycles.map((c) => String(c._id)),
        ],
      },
      explanationSource: 'deterministic_kb',
      limitations: [
        'Grounded in curated rotation references and farm-derived indicators; verify local cultivar and rainfall conditions.',
      ],
    };
  });

  return {
    farmId: String(farm._id),
    boundaryId: String(snapshot.boundaryId),
    currentCrop: activeCycle?.cropName || null,
    previousCrops: previousCropsSummary,
    repeatedCropFamilyDetected: repeatedFamily,
    summary: `Evaluated ${recommendations.length} crop rotation option(s) following ${referenceCropName}.`,
    recommendations,
    limitations: Array.from(new Set(limitations)),
  };
}

function validateRotationOutputAgainstKb(output, kbEntries) {
  const byNextCrop = new Map(
    kbEntries.map((e) => [e.recommendedNextCrop.toLowerCase(), e])
  );

  for (const rec of output.recommendations) {
    const kbMatch = byNextCrop.get(rec.recommendedNextCrop.toLowerCase());
    if (!kbMatch) {
      throw new ApiError(
        502,
        `Crop Rotation Advisor referenced unknown crop "${rec.recommendedNextCrop}" not in curated KB`,
        'INVALID_ADVISOR_EVIDENCE_REFERENCE'
      );
    }
    if (rec.compatibilityStatus !== kbMatch.compatibilityStatus) {
      throw new ApiError(
        502,
        `Crop Rotation Advisor altered compatibility status for "${rec.recommendedNextCrop}"`,
        'INVALID_ADVISOR_EVIDENCE_REFERENCE'
      );
    }
    const validIds = rec.evidenceReferences.knowledgeBaseIds.every(
      (id) => id === kbMatch.id
    );
    if (!validIds) {
      throw new ApiError(
        502,
        `Crop Rotation Advisor referenced invalid knowledgeBaseId for "${rec.recommendedNextCrop}"`,
        'INVALID_ADVISOR_EVIDENCE_REFERENCE'
      );
    }
  }
}

async function resolveFarmRotationContext(farmId, ownerId, { currentCrop, season } = {}) {
  const farm = await verifyFarmOwnership(farmId, ownerId);

  if (!farm.currentBoundaryId) {
    throw new ApiError(
      400,
      'A confirmed farm boundary is required before requesting crop rotation recommendations',
      'CONFIRMED_BOUNDARY_REQUIRED'
    );
  }

  if (!farm.currentIntelligenceSnapshotId) {
    throw new ApiError(
      409,
      'Shared Farm Intelligence snapshot is missing. Generate farm intelligence first.',
      'INTELLIGENCE_SNAPSHOT_REQUIRED'
    );
  }

  const snapshot = await FarmIntelligenceSnapshot.findById(
    farm.currentIntelligenceSnapshotId
  ).lean();
  if (!snapshot) {
    throw new ApiError(404, 'Current intelligence snapshot not found', 'INTELLIGENCE_SNAPSHOT_NOT_FOUND');
  }

  const soilBaseline = await FarmBaseline.findOne({
    farmId: farm._id,
    boundaryId: snapshot.boundaryId,
    status: 'completed',
  })
    .sort({ version: -1 })
    .lean();

  if (!soilBaseline) {
    throw new ApiError(
      409,
      'A completed Soil Health assessment is required before requesting crop rotation recommendations.',
      'SOIL_ASSESSMENT_REQUIRED'
    );
  }

  const cycles = await FarmCropCycle.find({
    farmId: farm._id,
    boundaryId: snapshot.boundaryId,
  })
    .sort({ plantingDate: -1, createdAt: -1 })
    .lean();

  // Only active and harvested cycles establish cultivation; planned/cancelled do not!
  const activeCycles = cycles.filter((c) => c.status === 'active');
  if (activeCycles.length > 1) {
    throw new ApiError(
      409,
      'Conflicting active crop cycles found for this farm boundary. Please resolve before generating rotation advice.',
      'CONFLICTING_CROP_HISTORY'
    );
  }

  const activeCycle = activeCycles[0] || null;
  const completedCycles = cycles.filter((c) => c.status === 'harvested');

  // Authoritative active crop cycle cannot be silently overridden by conflicting API currentCrop
  if (
    activeCycle &&
    currentCrop &&
    currentCrop.trim().toLowerCase() !== activeCycle.cropName.trim().toLowerCase()
  ) {
    throw new ApiError(
      409,
      `Supplied currentCrop "${currentCrop}" conflicts with active crop cycle "${activeCycle.cropName}"`,
      'CURRENT_CROP_CONFLICT'
    );
  }

  const referenceCropName = (
    activeCycle?.cropName ||
    currentCrop ||
    completedCycles[0]?.cropName ||
    ''
  ).trim();
  if (!referenceCropName) {
    throw new ApiError(
      409,
      'Current crop or completed crop history is required. Record a crop cycle first.',
      'CROP_CONTEXT_REQUIRED'
    );
  }

  const referenceCropFamily =
    activeCycle?.cropFamily ||
    completedCycles[0]?.cropFamily ||
    ROTATION_KB.crops.find((c) => c.cropName.toLowerCase() === referenceCropName.toLowerCase())
      ?.cropFamily ||
    'unspecified';

  const recentFamilies = [
    ...(activeCycle ? [activeCycle.cropFamily] : []),
    ...completedCycles.slice(0, 2).map((c) => c.cropFamily),
  ].filter((f) => f && f !== 'unspecified');
  const repeatedFamily =
    recentFamilies.length >= 2 && recentFamilies[0] === recentFamilies[1];

  const targetSeason = (season || activeCycle?.season || '').trim();

  const serializeCycle = (c) => ({
    id: String(c._id),
    cropName: c.cropName,
    cropFamily: c.cropFamily || 'unspecified',
    status: c.status,
    plantingDate: new Date(c.plantingDate).toISOString(),
    expectedHarvestDate: c.expectedHarvestDate ? new Date(c.expectedHarvestDate).toISOString() : null,
    season: c.season || '',
    updatedAt: c.updatedAt ? new Date(c.updatedAt).toISOString() : null,
  });

  const cropHistorySignature = {
    explicitCurrentCrop: activeCycle ? null : currentCrop || null,
    activeCycle: activeCycle ? serializeCycle(activeCycle) : null,
    completedCycles: completedCycles.map(serializeCycle),
  };

  return {
    farm,
    snapshot,
    soilBaseline,
    activeCycle,
    completedCycles,
    referenceCropName,
    referenceCropFamily,
    repeatedFamily,
    targetSeason,
    cropHistorySignature,
  };
}

function mapCropRotationLlmOutputToRecommendation({ llmOutput, ctx, kbEntries }) {
  const kbByCrop = new Map(
    kbEntries.map((entry) => [
      String(entry.recommendedNextCrop || entry.cropName || '').trim().toLowerCase(),
      entry,
    ])
  );
  const derivedIndicators = [];
  if (ctx.snapshot?.soilMetrics?.soilMoisture?.value !== undefined) derivedIndicators.push('soilMoisture');
  if (ctx.snapshot?.vegetationMetrics?.ndvi?.mean !== undefined) derivedIndicators.push('ndvi');
  const cycleIds = (ctx.cropCycles || []).map((c) => String(c._id));
  const prevCropsFormatted = (ctx.completedCycles || []).map((c) => ({
    cropName: c.cropName,
    cropFamily: c.cropFamily || 'unknown',
    status: c.status,
    plantingDate: c.plantingDate ? new Date(c.plantingDate).toISOString() : '',
  }));

  const prevFamily = String(ctx.referenceCropFamily || '').trim().toLowerCase();

  return {
    farmId: String(ctx.farm._id),
    boundaryId: String(ctx.snapshot.boundaryId),
    currentCrop: ctx.activeCycle?.cropName || ctx.referenceCropName || null,
    previousCrops: prevCropsFormatted,
    repeatedCropFamilyDetected: Boolean(ctx.repeatedCropFamilyDetected),
    summary: llmOutput.summary,
    recommendations: llmOutput.recommendations.map((rec) => {
      const kbEntry = kbByCrop.get(rec.recommendedNextCrop.trim().toLowerCase());
      const recFamily = rec.recommendedCropFamily.trim().toLowerCase();
      return {
        recommendedNextCrop: rec.recommendedNextCrop,
        recommendedCropFamily: rec.recommendedCropFamily,
        compatibilityStatus: rec.compatibilityStatus,
        isDifferentFamily: prevFamily ? recFamily !== prevFamily : true,
        reasoning: rec.reasoning,
        benefits: rec.benefits,
        risks: rec.risks,
        soilConsiderations: (rec.soilConsiderations || []).join(' ') || 'See Farm Intelligence snapshot.',
        seasonalConsiderations: (rec.seasonalConsiderations || []).join(' ') || 'Verify local planting window.',
        waterConsiderations: (rec.waterConsiderations || []).join(' ') || 'Verify seasonal moisture.',
        plantingConsiderations: (rec.plantingConsiderations || []).join(' ') || 'Follow standard spacing.',
        evidenceReferences: {
          knowledgeBaseIds: [kbEntry?.id || rec.recommendedNextCrop.toLowerCase()],
          knowledgeBaseSources: kbEntry?.sourceReferences?.length
            ? kbEntry.sourceReferences
            : rec.evidenceReferences,
          farmDerivedIndicators: derivedIndicators,
          cropHistoryCycleIds: cycleIds,
        },
        explanationSource: 'ai_assisted_validated',
        limitations: llmOutput.limitations,
      };
    }),
    limitations: llmOutput.limitations,
    farmerPresentation: llmOutput.farmerPresentation || undefined,
  };
}

export async function generateCropRotationRecommendations({
  farmId,
  ownerId,
  currentCrop,
  season,
  forceRefresh = false,
  explainer = null,
  modelVersion = CROP_ROTATION_MODEL_VERSION,
  llmInvoker = null,
  fetchImpl = null,
  llmConfigOverride = null,
}) {
  const ctx = await resolveFarmRotationContext(farmId, ownerId, { currentCrop, season });

  const hasAnyProviderKey =
    (env.llm?.enabled && env.llm?.apiKey) ||
    (env.llm?.gemini?.enabled && env.llm?.gemini?.apiKey);

  const envLlmReady =
    hasAnyProviderKey &&
    (env.nodeEnv !== 'test' || process.env.OPENROUTER_LIVE_TEST === 'true');

  const llmActive = Boolean(
    !explainer && (llmInvoker || fetchImpl || llmConfigOverride || envLlmReady)
  );
  const hashModelVersion = llmActive
    ? `${modelVersion}:${CROP_ROTATION_PROMPT_VERSION}:${CROP_ROTATION_SCHEMA_VERSION}`
    : modelVersion;

  const dependencyHash = computeRotationDependencyHash({
    boundaryVersion: ctx.snapshot.boundaryVersion,
    snapshotVersion: ctx.snapshot.snapshotVersion,
    soilBaselineVersion: ctx.soilBaseline.version,
    soilDependencyHash: ctx.soilBaseline.dependencyHash || '',
    cropHistorySignature: ctx.cropHistorySignature,
    targetSeason: ctx.targetSeason,
    knowledgeBaseVersion: ROTATION_KB.knowledgeBaseVersion,
    modelVersion: hashModelVersion,
  });

  if (!forceRefresh) {
    const cached = await AdvisorRecommendation.findOne({
      farmId: ctx.farm._id,
      advisorType: 'crop_rotation',
      dependencyHash,
    })
      .sort({ version: -1 })
      .lean();

    if (cached) {
      return { recommendation: cached, cached: true };
    }
  }

  const lockKey = `${ctx.farm._id}:${dependencyHash}:${forceRefresh ? 'refresh' : 'cached'}`;
  if (inFlightRotationRuns.has(lockKey)) {
    return inFlightRotationRuns.get(lockKey);
  }

  const workPromise = (async () => {
    const runDoc = await AdvisorRun.create({
      farmId: ctx.farm._id,
      advisorType: 'crop_rotation',
      snapshotId: ctx.snapshot._id,
      dependencyHash,
      status: 'RUNNING',
      startedAt: new Date(),
    });

    try {
      const kbEntries = lookupRotationRelationships(ctx.referenceCropName, ctx.targetSeason);
      let rawOutput;
      let resolvedModelVersion = modelVersion;

      if (explainer) {
        rawOutput = await explainer({ ...ctx, kbEntries });
      } else if (llmActive) {
        const invokeFn = llmInvoker || invokeCropRotationLlm;
        const llmResponse = await invokeFn({
          currentCrop: ctx.activeCycle?.cropName || ctx.referenceCropName || null,
          previousCrops: (ctx.completedCycles || []).map((c) => c.cropName),
          cropHistory: ctx.cropCycles || [],
          season: ctx.targetSeason || null,
          snapshot: ctx.snapshot,
          soilBaseline: ctx.soilBaseline,
          kbEntries,
          knowledgeBaseVersion: ROTATION_KB.knowledgeBaseVersion,
          farmId: String(ctx.farm._id),
          advisorRunId: String(runDoc._id),
          fetchImpl,
          configOverride: llmConfigOverride,
        });
        rawOutput = mapCropRotationLlmOutputToRecommendation({
          llmOutput: llmResponse.output,
          ctx,
          kbEntries,
        });
        resolvedModelVersion =
          llmResponse.telemetry?.actualModel ||
          llmResponse.telemetry?.configuredModel ||
          'openrouter/free';
      } else {
        rawOutput = buildRotationGuidance({ ...ctx, kbEntries });
      }

      const validated = cropRotationOutputSchema.parse(rawOutput);
      validateRotationOutputAgainstKb(validated, kbEntries);
      validated.farmerPresentation = mergeFarmerPresentation(
        validated.farmerPresentation,
        buildCropRotationFarmerPresentation({ result: validated, snapshot: ctx.snapshot })
      );

      const latestRec = await AdvisorRecommendation.findOne({
        farmId: ctx.farm._id,
        advisorType: 'crop_rotation',
      })
        .sort({ version: -1 })
        .select('version')
        .lean();
      const nextVersion = latestRec ? latestRec.version + 1 : 1;

      const status =
        validated.recommendations.length === 0 ? 'insufficient_evidence' : 'completed';

      await AdvisorRecommendation.updateMany(
        {
          farmId: ctx.farm._id,
          advisorType: 'crop_rotation',
          validityStatus: 'valid',
        },
        { $set: { validityStatus: 'superseded' } }
      );

      const created = await AdvisorRecommendation.create({
        farmId: ctx.farm._id,
        boundaryId: ctx.snapshot.boundaryId,
        boundaryVersion: ctx.snapshot.boundaryVersion,
        cropCycleId: ctx.activeCycle?._id || ctx.completedCycles[0]?._id || null,
        intelligenceSnapshotId: ctx.snapshot._id,
        intelligenceSnapshotVersion: ctx.snapshot.snapshotVersion,
        soilBaselineId: ctx.soilBaseline._id,
        soilBaselineVersion: ctx.soilBaseline.version,
        advisorType: 'crop_rotation',
        version: nextVersion,
        inputContext: {
          referenceCropName: ctx.referenceCropName,
          targetSeason: ctx.targetSeason,
          cropHistorySignature: ctx.cropHistorySignature,
        },
        knowledgeBaseVersion: ROTATION_KB.knowledgeBaseVersion,
        modelVersion: resolvedModelVersion,
        dependencyHash,
        status,
        validityStatus: 'valid',
        result: validated,
        generatedAt: new Date(),
      });

      runDoc.status = 'COMPLETED';
      runDoc.completedAt = new Date();
      await runDoc.save();

      return { recommendation: created.toObject(), cached: false };
    } catch (err) {
      runDoc.status = 'FAILED';
      runDoc.error = err.message;
      runDoc.completedAt = new Date();
      await runDoc.save();
      throw err;
    }
  })();

  inFlightRotationRuns.set(lockKey, workPromise);
  try {
    return await workPromise;
  } finally {
    inFlightRotationRuns.delete(lockKey);
  }
}

export async function getLatestCropRotationRecommendation(farmId, ownerId) {
  await verifyFarmOwnership(farmId, ownerId);
  const latest = await AdvisorRecommendation.findOne({
    farmId,
    advisorType: 'crop_rotation',
  })
    .sort({ version: -1 })
    .lean();

  if (!latest) {
    throw new ApiError(
      404,
      'No crop rotation recommendation has been generated for this farm yet',
      'RECOMMENDATION_NOT_FOUND'
    );
  }

  let isStale = false;
  try {
    const ctx = await resolveFarmRotationContext(farmId, ownerId, {
      currentCrop: latest.inputContext?.cropHistorySignature?.explicitCurrentCrop || undefined,
      season: latest.inputContext?.targetSeason || undefined,
    });

    const currentHash = computeRotationDependencyHash({
      boundaryVersion: ctx.snapshot.boundaryVersion,
      snapshotVersion: ctx.snapshot.snapshotVersion,
      soilBaselineVersion: ctx.soilBaseline.version,
      soilDependencyHash: ctx.soilBaseline.dependencyHash || '',
      cropHistorySignature: ctx.cropHistorySignature,
      targetSeason: ctx.targetSeason,
      knowledgeBaseVersion: ROTATION_KB.knowledgeBaseVersion,
      modelVersion: latest.modelVersion || CROP_ROTATION_MODEL_VERSION,
    });

    if (currentHash !== latest.dependencyHash) {
      isStale = true;
    }
  } catch {
    isStale = true;
  }

  if (isStale) {
    if (latest.validityStatus === 'valid') {
      await AdvisorRecommendation.updateOne(
        { _id: latest._id },
        { $set: { validityStatus: 'stale' } }
      );
    }
    throw new ApiError(
      409,
      'Latest crop rotation recommendation is stale due to updated farm or crop-history dependencies; regeneration is required.',
      'RECOMMENDATION_STALE',
      { regenerationRequired: true, latestVersion: latest.version }
    );
  }

  return latest;
}

export async function listCropRotationRecommendations(farmId, ownerId) {
  await verifyFarmOwnership(farmId, ownerId);
  return AdvisorRecommendation.find({
    farmId,
    advisorType: 'crop_rotation',
  })
    .sort({ version: -1 })
    .lean();
}
