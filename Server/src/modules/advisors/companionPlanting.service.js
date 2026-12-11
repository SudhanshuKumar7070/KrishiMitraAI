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
import { invokeCompanionPlantingLlm } from './companion-planting/companionPlanting.llm.js';
import { COMPANION_PLANTING_PROMPT_VERSION } from './companion-planting/companionPlanting.prompt.js';
import { COMPANION_PLANTING_SCHEMA_VERSION } from './companion-planting/companionPlanting.schema.js';
import {
  farmerPresentationSchema,
  buildCompanionPlantingFarmerPresentation,
  mergeFarmerPresentation,
} from './farmerPresentation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const KB_PATH = path.resolve(__dirname, './knowledge/companionPlanting.kb.json');
const COMPANION_KB = JSON.parse(fs.readFileSync(KB_PATH, 'utf-8'));

export const COMPANION_MODEL_VERSION = 'companion-kb-deterministic-v1';

const recommendationItemSchema = z.object({
  primaryCrop: z.string().min(1),
  companionCrop: z.string().min(1),
  compatibilityStatus: z.enum([
    'compatible',
    'conditionally_compatible',
    'incompatible',
    'insufficient_evidence',
  ]),
  benefits: z.array(z.string()),
  potentialRisks: z.array(z.string()),
  plantingConsiderations: z.array(z.string()),
  reasoning: z.string().min(5),
  evidenceReferences: z.object({
    knowledgeBaseIds: z.array(z.string()).min(1),
    knowledgeBaseSources: z.array(z.string()).min(1),
    farmDerivedIndicators: z.array(z.string()),
  }),
  evidenceQuality: z.enum(['curated_extension_source', 'insufficient_evidence']),
  explanationSource: z.enum(['deterministic_kb', 'ai_assisted_validated']),
  limitations: z.array(z.string()),
});

export const companionPlantingOutputSchema = z.object({
  primaryCrop: z.string().min(1),
  summary: z.string().min(5),
  recommendations: z.array(recommendationItemSchema),
  limitations: z.array(z.string()),
  farmerPresentation: farmerPresentationSchema.optional(),
});

const inFlightCompanionRuns = new Map();

export function lookupCompanionRelationships(primaryCrop) {
  const normalized = String(primaryCrop || '').trim().toLowerCase();
  if (!normalized) return [];
  return COMPANION_KB.relationships.filter(
    (rel) => rel.primaryCrop.toLowerCase() === normalized
  );
}

export function computeCompanionDependencyHash({
  boundaryVersion,
  snapshotVersion,
  soilBaselineVersion,
  soilDependencyHash,
  cropContext,
  knowledgeBaseVersion = COMPANION_KB.knowledgeBaseVersion,
  modelVersion = COMPANION_MODEL_VERSION,
}) {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        boundaryVersion,
        snapshotVersion,
        soilBaselineVersion,
        soilDependencyHash,
        cropContext,
        knowledgeBaseVersion,
        modelVersion,
      })
    )
    .digest('hex');
}

function deriveFarmContextNotes(snapshot, soilBaseline, kbEntry) {
  const farmIndicators = [];
  const considerations = [];

  if (kbEntry.growingConditionConsiderations?.spacingNote) {
    considerations.push(kbEntry.growingConditionConsiderations.spacingNote);
  }

  const moistureInd = soilBaseline.metrics?.moistureIndicator;
  if (moistureInd === 'low') {
    farmIndicators.push('soilBaseline.metrics.moistureIndicator=low');
    considerations.push(
      'Farm-derived indicator: Low modelled topsoil moisture detected; widen intercrop spacing or mulch to reduce moisture competition.'
    );
  } else if (moistureInd === 'unavailable') {
    considerations.push(
      'Modelled soil moisture is unavailable; verify field moisture before intercropping.'
    );
  }

  if (soilBaseline.metrics?.slopeErosionWatch === true) {
    farmIndicators.push('soilBaseline.metrics.slopeErosionWatch=true');
    considerations.push(
      'Farm-derived indicator: Mean slope exceeds 8°; align companion strips along contour lines.'
    );
  }

  if (snapshot.status !== 'complete') {
    considerations.push(
      `Shared Farm Intelligence status is "${snapshot.status}"; field verification is advised.`
    );
  }

  return { farmIndicators, considerations };
}

function defaultDeterministicBuilder({ primaryCrop, snapshot, soilBaseline, kbEntries }) {
  if (kbEntries.length === 0) {
    return {
      primaryCrop,
      summary: `Insufficient curated evidence for companion planting with "${primaryCrop}".`,
      recommendations: [],
      limitations: [
        `No verified companion-planting entries exist for "${primaryCrop}" in knowledge base ${COMPANION_KB.knowledgeBaseVersion}.`,
        'Krishimitra AI does not invent unverified or folklore companion relationships.',
      ],
    };
  }

  const recommendations = kbEntries.map((entry) => {
    const { farmIndicators, considerations } = deriveFarmContextNotes(
      snapshot,
      soilBaseline,
      entry
    );

    const reasoning =
      entry.compatibilityStatus === 'incompatible'
        ? `${entry.companionCrop} is marked incompatible with ${entry.primaryCrop} based on documented agronomic risks.`
        : `${entry.companionCrop} is ${entry.compatibilityStatus.replace('_', ' ')} with ${entry.primaryCrop} based on curated extension references.`;

    return {
      primaryCrop: entry.primaryCrop,
      companionCrop: entry.companionCrop,
      compatibilityStatus: entry.compatibilityStatus,
      benefits: entry.documentedBenefits,
      potentialRisks: entry.potentialRisks,
      plantingConsiderations: considerations,
      reasoning,
      evidenceReferences: {
        knowledgeBaseIds: [entry.id],
        knowledgeBaseSources: entry.sourceReferences,
        farmDerivedIndicators: farmIndicators,
      },
      evidenceQuality: 'curated_extension_source',
      explanationSource: 'deterministic_kb',
      limitations: [
        'Compatibility is grounded in general agronomic references; local cultivar and pest pressure should be verified in the field.',
      ],
    };
  });

  return {
    primaryCrop,
    summary: `Generated ${recommendations.length} evidence-based companion planting evaluation(s) for ${primaryCrop}.`,
    recommendations,
    limitations: [...(snapshot.limitations || [])],
  };
}

function validateAgainstKnowledgeBase(output, kbEntries) {
  const allowedByCompanion = new Map(
    kbEntries.map((e) => [e.companionCrop.toLowerCase(), e])
  );

  for (const rec of output.recommendations) {
    const kbMatch = allowedByCompanion.get(rec.companionCrop.toLowerCase());
    if (!kbMatch) {
      throw new ApiError(
        502,
        `Companion Planting Advisor referenced unknown companion crop "${rec.companionCrop}" not present in curated knowledge base`,
        'INVALID_ADVISOR_EVIDENCE_REFERENCE'
      );
    }
    if (rec.compatibilityStatus !== kbMatch.compatibilityStatus) {
      throw new ApiError(
        502,
        `Companion Planting Advisor altered compatibility status for "${rec.companionCrop}"`,
        'INVALID_ADVISOR_EVIDENCE_REFERENCE'
      );
    }
    const validIds = rec.evidenceReferences.knowledgeBaseIds.every(
      (id) => id === kbMatch.id
    );
    if (!validIds) {
      throw new ApiError(
        502,
        `Companion Planting Advisor referenced invalid knowledgeBaseId for "${rec.companionCrop}"`,
        'INVALID_ADVISOR_EVIDENCE_REFERENCE'
      );
    }
  }
}

function mapCompanionLlmOutputToRecommendation({ llmOutput, primaryCrop, kbEntries, snapshot }) {
  const kbByCompanion = new Map(
    kbEntries.map((entry) => [String(entry.companionCrop || '').trim().toLowerCase(), entry])
  );
  const derivedIndicators = [];
  if (snapshot?.soilMetrics?.soilMoisture?.value !== undefined) derivedIndicators.push('soilMoisture');
  if (snapshot?.vegetationMetrics?.ndvi?.mean !== undefined) derivedIndicators.push('ndvi');

  return {
    primaryCrop,
    summary: llmOutput.summary,
    recommendations: llmOutput.recommendations.map((rec) => {
      const kbEntry = kbByCompanion.get(rec.companionCrop.trim().toLowerCase());
      return {
        primaryCrop,
        companionCrop: rec.companionCrop,
        compatibilityStatus: rec.compatibilityStatus,
        benefits: rec.benefits,
        potentialRisks: rec.potentialRisks,
        plantingConsiderations: rec.plantingConsiderations,
        reasoning: rec.reasoning,
        evidenceReferences: {
          knowledgeBaseIds: [kbEntry?.id || rec.companionCrop.toLowerCase()],
          knowledgeBaseSources: kbEntry?.sourceReferences?.length
            ? kbEntry.sourceReferences
            : rec.evidenceReferences,
          farmDerivedIndicators: derivedIndicators,
        },
        evidenceQuality: 'curated_extension_source',
        explanationSource: 'ai_assisted_validated',
        limitations: llmOutput.limitations,
      };
    }),
    limitations: llmOutput.limitations,
    farmerPresentation: llmOutput.farmerPresentation || undefined,
  };
}

export async function generateCompanionPlantingRecommendations({
  farmId,
  ownerId,
  cropCycleId,
  cropName,
  season,
  forceRefresh = false,
  explainer = null,
  modelVersion = COMPANION_MODEL_VERSION,
  llmInvoker = null,
  fetchImpl = null,
  llmConfigOverride = null,
}) {
  const farm = await verifyFarmOwnership(farmId, ownerId);

  if (!farm.currentBoundaryId) {
    throw new ApiError(
      400,
      'A confirmed farm boundary is required before requesting companion planting recommendations',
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
      'A completed Soil Health assessment is required before requesting companion planting recommendations.',
      'SOIL_ASSESSMENT_REQUIRED'
    );
  }

  // Resolve crop context strictly from this farm's crop cycles or explicit request input
  let selectedCycle = null;
  if (cropCycleId) {
    selectedCycle = await FarmCropCycle.findOne({
      _id: cropCycleId,
      farmId: farm._id,
    }).lean();
    if (!selectedCycle) {
      throw new ApiError(404, 'Crop cycle not found for this farm', 'CROP_CYCLE_NOT_FOUND');
    }
    if (String(selectedCycle.boundaryId) !== String(snapshot.boundaryId)) {
      throw new ApiError(
        409,
        'Selected crop cycle belongs to a different or superseded boundary version',
        'CROP_CYCLE_BOUNDARY_MISMATCH'
      );
    }
  } else if (!cropName) {
    selectedCycle = await FarmCropCycle.findOne({
      farmId: farm._id,
      boundaryId: snapshot.boundaryId,
      status: { $in: ['active', 'planned'] },
    })
      .sort({ status: 1, plantingDate: -1 })
      .lean();
  }

  const resolvedCropName = (cropName || selectedCycle?.cropName || '').trim();
  if (!resolvedCropName) {
    throw new ApiError(
      409,
      'Current or planned crop context is required. Record a crop cycle or provide cropName.',
      'CROP_CONTEXT_REQUIRED'
    );
  }

  const cropContext = {
    cropCycleId: selectedCycle ? String(selectedCycle._id) : null,
    cropName: resolvedCropName,
    cropFamily: selectedCycle?.cropFamily || 'unspecified',
    season: season || selectedCycle?.season || '',
    cropUpdatedAt: selectedCycle?.updatedAt ? new Date(selectedCycle.updatedAt).toISOString() : null,
  };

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
    ? `${modelVersion}:${COMPANION_PLANTING_PROMPT_VERSION}:${COMPANION_PLANTING_SCHEMA_VERSION}`
    : modelVersion;

  const dependencyHash = computeCompanionDependencyHash({
    boundaryVersion: snapshot.boundaryVersion,
    snapshotVersion: snapshot.snapshotVersion,
    soilBaselineVersion: soilBaseline.version,
    soilDependencyHash: soilBaseline.dependencyHash || '',
    cropContext,
    knowledgeBaseVersion: COMPANION_KB.knowledgeBaseVersion,
    modelVersion: hashModelVersion,
  });

  if (!forceRefresh) {
    const cached = await AdvisorRecommendation.findOne({
      farmId: farm._id,
      advisorType: 'companion_planting',
      dependencyHash,
    })
      .sort({ version: -1 })
      .lean();

    if (cached) {
      return { recommendation: cached, cached: true };
    }
  }

  const lockKey = `${farm._id}:${dependencyHash}:${forceRefresh ? 'refresh' : 'cached'}`;
  if (inFlightCompanionRuns.has(lockKey)) {
    return inFlightCompanionRuns.get(lockKey);
  }

  const workPromise = (async () => {
    const runDoc = await AdvisorRun.create({
      farmId: farm._id,
      advisorType: 'companion_planting',
      snapshotId: snapshot._id,
      dependencyHash,
      status: 'RUNNING',
      startedAt: new Date(),
    });

    try {
      const kbEntries = lookupCompanionRelationships(resolvedCropName);
      let rawOutput;
      let resolvedModelVersion = modelVersion;

      if (explainer) {
        rawOutput = await explainer({ primaryCrop: resolvedCropName, snapshot, soilBaseline, kbEntries });
      } else if (llmActive) {
        const invokeFn = llmInvoker || invokeCompanionPlantingLlm;
        const llmResponse = await invokeFn({
          primaryCrop: resolvedCropName,
          cropFamily: selectedCycle?.cropFamily || null,
          season: season || selectedCycle?.season || null,
          snapshot,
          soilBaseline,
          kbEntries,
          knowledgeBaseVersion: COMPANION_KB.knowledgeBaseVersion,
          farmId: String(farm._id),
          advisorRunId: String(runDoc._id),
          fetchImpl,
          configOverride: llmConfigOverride,
        });
        rawOutput = mapCompanionLlmOutputToRecommendation({
          llmOutput: llmResponse.output,
          primaryCrop: resolvedCropName,
          kbEntries,
          snapshot,
        });
        resolvedModelVersion =
          llmResponse.telemetry?.actualModel ||
          llmResponse.telemetry?.configuredModel ||
          'openrouter/free';
      } else {
        rawOutput = defaultDeterministicBuilder({
          primaryCrop: resolvedCropName,
          snapshot,
          soilBaseline,
          kbEntries,
        });
      }

      const validated = companionPlantingOutputSchema.parse(rawOutput);
      validateAgainstKnowledgeBase(validated, kbEntries);
      validated.farmerPresentation = mergeFarmerPresentation(
        validated.farmerPresentation,
        buildCompanionPlantingFarmerPresentation({ result: validated, snapshot })
      );

      const latestRec = await AdvisorRecommendation.findOne({
        farmId: farm._id,
        advisorType: 'companion_planting',
      })
        .sort({ version: -1 })
        .select('version')
        .lean();
      const nextVersion = latestRec ? latestRec.version + 1 : 1;

      const status =
        validated.recommendations.length === 0 ? 'insufficient_evidence' : 'completed';

      // Mark prior valid recommendations as superseded while preserving history
      await AdvisorRecommendation.updateMany(
        {
          farmId: farm._id,
          advisorType: 'companion_planting',
          validityStatus: 'valid',
        },
        { $set: { validityStatus: 'superseded' } }
      );

      const created = await AdvisorRecommendation.create({
        farmId: farm._id,
        boundaryId: snapshot.boundaryId,
        boundaryVersion: snapshot.boundaryVersion,
        cropCycleId: selectedCycle?._id || null,
        intelligenceSnapshotId: snapshot._id,
        intelligenceSnapshotVersion: snapshot.snapshotVersion,
        soilBaselineId: soilBaseline._id,
        soilBaselineVersion: soilBaseline.version,
        advisorType: 'companion_planting',
        version: nextVersion,
        inputContext: cropContext,
        knowledgeBaseVersion: COMPANION_KB.knowledgeBaseVersion,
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

  inFlightCompanionRuns.set(lockKey, workPromise);
  try {
    return await workPromise;
  } finally {
    inFlightCompanionRuns.delete(lockKey);
  }
}

export async function getLatestCompanionRecommendation(farmId, ownerId) {
  const farm = await verifyFarmOwnership(farmId, ownerId);
  const latest = await AdvisorRecommendation.findOne({
    farmId,
    advisorType: 'companion_planting',
  })
    .sort({ version: -1 })
    .lean();

  if (!latest) {
    throw new ApiError(
      404,
      'No companion planting recommendation has been generated for this farm yet',
      'RECOMMENDATION_NOT_FOUND'
    );
  }

  // Verify whether latest recommendation is still valid for current farm dependencies
  const snapshot = farm.currentIntelligenceSnapshotId
    ? await FarmIntelligenceSnapshot.findById(farm.currentIntelligenceSnapshotId).lean()
    : null;
  const soilBaseline = snapshot
    ? await FarmBaseline.findOne({
        farmId: farm._id,
        boundaryId: snapshot.boundaryId,
        status: 'completed',
      })
        .sort({ version: -1 })
        .lean()
    : null;

  let isStale = false;
  if (!snapshot || !soilBaseline || String(farm.currentBoundaryId) !== String(latest.boundaryId)) {
    isStale = true;
  } else {
    const activeCycle = await FarmCropCycle.findOne({
      farmId: farm._id,
      boundaryId: snapshot.boundaryId,
      status: { $in: ['active', 'planned'] },
    })
      .sort({ status: 1, plantingDate: -1 })
      .lean();

    const currentCropContext = latest.cropCycleId
      ? activeCycle && String(activeCycle._id) === String(latest.cropCycleId)
        ? {
            cropCycleId: String(activeCycle._id),
            cropName: activeCycle.cropName,
            cropFamily: activeCycle.cropFamily || 'unspecified',
            season: latest.inputContext?.season || activeCycle.season || '',
            cropUpdatedAt: activeCycle.updatedAt ? new Date(activeCycle.updatedAt).toISOString() : null,
          }
        : null
      : latest.inputContext;

    if (!currentCropContext) {
      isStale = true;
    } else {
      const currentHash = computeCompanionDependencyHash({
        boundaryVersion: snapshot.boundaryVersion,
        snapshotVersion: snapshot.snapshotVersion,
        soilBaselineVersion: soilBaseline.version,
        soilDependencyHash: soilBaseline.dependencyHash || '',
        cropContext: currentCropContext,
        knowledgeBaseVersion: COMPANION_KB.knowledgeBaseVersion,
        modelVersion: latest.modelVersion || COMPANION_MODEL_VERSION,
      });
      if (currentHash !== latest.dependencyHash) {
        isStale = true;
      }
    }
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
      'Latest companion planting recommendation is stale due to updated farm dependencies; regeneration is required.',
      'RECOMMENDATION_STALE',
      { regenerationRequired: true, latestVersion: latest.version }
    );
  }

  return latest;
}

export async function listCompanionRecommendations(farmId, ownerId) {
  await verifyFarmOwnership(farmId, ownerId);
  return AdvisorRecommendation.find({
    farmId,
    advisorType: 'companion_planting',
  })
    .sort({ version: -1 })
    .lean();
}
