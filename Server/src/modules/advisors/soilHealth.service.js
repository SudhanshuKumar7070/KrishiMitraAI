import crypto from 'crypto';
import { z } from 'zod';
import { FarmBaseline } from '../baselines/farmBaseline.model.js';
import { FarmIntelligenceSnapshot } from '../intelligence/farmIntelligenceSnapshot.model.js';
import { verifyFarmOwnership } from '../farms/farm.service.js';
import { AdvisorRun } from './advisorRun.model.js';
import env from '../../config/env.js';
import ApiError from '../../utils/ApiError.js';
import { invokeSoilHealthLlm } from './soil-health/soilHealth.llm.js';
import { SOIL_HEALTH_PROMPT_VERSION } from './soil-health/soilHealth.prompt.js';
import { SOIL_HEALTH_SCHEMA_VERSION } from './soil-health/soilHealth.schema.js';
import {
  buildSoilHealthFarmerPresentation,
  mergeFarmerPresentation,
} from './farmerPresentation.js';

export const SOIL_HEALTH_PROCESSING_VERSION = 'soil-health-v1.0';
export const SOIL_HEALTH_MODEL_VERSION = 'deterministic-evidence-v1';

const UNSUPPORTED_CLAIM_PATTERNS = [
  /\bnpk\b/i,
  /\bnitrogen deficiency\b/i,
  /\bphosphorus deficiency\b/i,
  /\bpotassium deficiency\b/i,
  /\bsoil ph\b/i,
  /\borganic carbon\b/i,
  /\bsoil fertility is (high|low|poor|rich)\b/i,
];

const soilHealthFindingSchema = z.object({
  category: z.enum(['soil_moisture', 'vegetation_cover', 'bare_soil', 'terrain', 'data_gap']),
  title: z.string().min(3).max(160),
  observation: z.string().min(5).max(600),
  rationale: z.string().min(5).max(600),
  guidance: z.string().min(5).max(600),
  confidence: z.enum(['low', 'moderate']),
  evidenceKeys: z.array(z.string()).min(1),
});

export const soilHealthInterpretationSchema = z.object({
  summary: z.string().min(10).max(1000),
  findings: z.array(soilHealthFindingSchema),
  missingInformation: z.array(z.string()),
  limitations: z.array(z.string()),
});

const inFlightAssessments = new Map();

export function computeSoilHealthDependencyHash({
  boundaryVersion,
  snapshotVersion,
  processingVersion = SOIL_HEALTH_PROCESSING_VERSION,
  modelVersion = SOIL_HEALTH_MODEL_VERSION,
}) {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        boundaryVersion,
        snapshotVersion,
        processingVersion,
        modelVersion,
      })
    )
    .digest('hex');
}

/**
 * Reproducible deterministic metric calculations derived strictly from Shared Farm Intelligence.
 * Never uses an LLM and never invents a numerical soil-health score.
 */
export function computeDeterministicSoilHealthMetrics(snapshot) {
  const moisture = snapshot.soilMetrics?.soilMoisture?.value ?? null;
  const surfaceTempK = snapshot.soilMetrics?.surfaceTemperature?.value ?? null;
  const soilTemp10cmK = snapshot.soilMetrics?.soilTemperature10cm?.value ?? null;

  const ndvi = snapshot.vegetationMetrics?.ndvi?.value ?? null;
  const savi = snapshot.vegetationMetrics?.savi?.value ?? null;
  const bsi = snapshot.vegetationMetrics?.bsi?.value ?? null;
  const ndmi = snapshot.vegetationMetrics?.ndmi?.value ?? null;

  const elevationM = snapshot.terrainMetrics?.elevation?.value ?? null;
  const slopeDeg = snapshot.terrainMetrics?.slope?.value ?? null;

  let moistureIndicator = 'unavailable';
  if (typeof moisture === 'number') {
    if (moisture < 0.15) moistureIndicator = 'low';
    else if (moisture <= 0.35) moistureIndicator = 'moderate';
    else moistureIndicator = 'high';
  }

  let bareSoilExposure = 'unavailable';
  if (typeof bsi === 'number') {
    if (bsi > 0.1) bareSoilExposure = 'elevated';
    else if (bsi >= -0.1) bareSoilExposure = 'moderate';
    else bareSoilExposure = 'low';
  }

  let vegetationCover = 'unavailable';
  if (typeof ndvi === 'number') {
    if (ndvi < 0.25) vegetationCover = 'sparse';
    else if (ndvi <= 0.55) vegetationCover = 'moderate';
    else vegetationCover = 'dense';
  }

  const slopeErosionWatch = typeof slopeDeg === 'number' ? slopeDeg > 8.0 : null;
  const sourcesAvailable = snapshot.dataQuality?.sourcesAvailable ?? 0;

  let assessmentStatus = 'adequate_baseline_indicators';
  if (sourcesAvailable === 0) {
    assessmentStatus = 'insufficient_data';
  } else if (sourcesAvailable < 3) {
    assessmentStatus = 'limited_evidence';
  }

  if (
    sourcesAvailable > 0 &&
    (moistureIndicator === 'low' || bareSoilExposure === 'elevated' || slopeErosionWatch === true)
  ) {
    assessmentStatus = 'indicators_requiring_attention';
  }

  return {
    moistureM3M3: moisture,
    surfaceTempCelsius: typeof surfaceTempK === 'number' ? Number((surfaceTempK - 273.15).toFixed(2)) : null,
    soilTemp10cmCelsius: typeof soilTemp10cmK === 'number' ? Number((soilTemp10cmK - 273.15).toFixed(2)) : null,
    ndvi,
    savi,
    bsi,
    ndmi,
    elevationMeters: elevationM,
    slopeDegrees: slopeDeg,
    moistureIndicator,
    bareSoilExposure,
    vegetationCover,
    slopeErosionWatch,
    sourcesAvailable,
    sourcesExpected: snapshot.dataQuality?.sourcesExpected ?? 3,
    assessmentStatus,
  };
}

function defaultDeterministicInterpreter(snapshot, metrics) {
  const findings = [];
  const missingInformation = [];
  const limitations = [...(snapshot.limitations || [])];

  if (metrics.moistureIndicator === 'low') {
    findings.push({
      category: 'soil_moisture',
      title: 'Low Provider-Modelled Topsoil Moisture',
      observation: `AgroMonitoring modelled soil moisture is ${metrics.moistureM3M3} m³/m³.`,
      rationale: 'Modelled moisture below 0.15 m³/m³ may indicate dry surface conditions.',
      guidance:
        'Verify topsoil moisture manually in the field before making irrigation or mulching decisions.',
      confidence: 'low',
      evidenceKeys: ['soilMetrics.soilMoisture'],
    });
  } else if (metrics.moistureIndicator === 'unavailable') {
    missingInformation.push('Modelled soil moisture and temperature from AgroMonitoring.');
  }

  if (metrics.bareSoilExposure === 'elevated') {
    findings.push({
      category: 'bare_soil',
      title: 'Elevated Surface Bare-Soil Signal (BSI)',
      observation: `Sentinel-2 Bare Soil Index (BSI) mean is ${metrics.bsi}.`,
      rationale:
        'Positive BSI indicates exposed surface soil relative to canopy cover; it is not proof of soil degradation.',
      guidance:
        'Consider ground-truthing surface cover and evaluating cover crops or organic mulch where bare soil is exposed.',
      confidence: 'moderate',
      evidenceKeys: ['vegetationMetrics.bsi'],
    });
  }

  if (metrics.vegetationCover !== 'unavailable') {
    findings.push({
      category: 'vegetation_cover',
      title: `Vegetation Greenness Signal (${metrics.vegetationCover})`,
      observation: `Sentinel-2 NDVI mean is ${metrics.ndvi} and SAVI mean is ${metrics.savi}.`,
      rationale:
        'NDVI reflects canopy greenness only and cannot measure soil fertility or nutrient availability.',
      guidance:
        'Use vegetation indices alongside field inspection and laboratory soil testing for nutrient management.',
      confidence: 'moderate',
      evidenceKeys: ['vegetationMetrics.ndvi', 'vegetationMetrics.savi'],
    });
  } else {
    missingInformation.push('Cloud-free Sentinel-2 optical vegetation indices (NDVI, SAVI, BSI, NDMI).');
  }

  if (metrics.slopeErosionWatch === true) {
    findings.push({
      category: 'terrain',
      title: 'Moderate-to-Steep Terrain Slope',
      observation: `Mean DEM-derived slope is ${metrics.slopeDegrees}° across the boundary.`,
      rationale: 'Slopes above 8° can increase surface runoff risk during heavy rainfall.',
      guidance:
        'Evaluate contour bunding, vegetative strips, or swales to slow surface water runoff.',
      confidence: 'moderate',
      evidenceKeys: ['terrainMetrics.slope'],
    });
  } else if (metrics.slopeDegrees === null) {
    missingInformation.push('Copernicus DEM terrain elevation and slope context.');
  }

  if (findings.length === 0) {
    findings.push({
      category: 'data_gap',
      title: 'Insufficient Environmental Evidence',
      observation: 'No usable satellite, terrain, or modelled soil metrics are available in the current snapshot.',
      rationale: 'Without persisted observations, soil health indicators cannot be evaluated.',
      guidance:
        'Run Information Gathering for the confirmed boundary and consider laboratory soil testing.',
      confidence: 'low',
      evidenceKeys: ['dataQuality'],
    });
  }

  limitations.push(
    'Remote sensing and modelled provider metrics cannot replace laboratory soil testing for pH, NPK, or organic carbon.'
  );

  const summary =
    metrics.assessmentStatus === 'insufficient_data'
      ? 'Insufficient data: no verified environmental observations are available to assess soil-related indicators.'
      : `Qualitative assessment (${metrics.assessmentStatus.replace(/_/g, ' ')}) based on ${metrics.sourcesAvailable} of ${metrics.sourcesExpected} data sources.`;

  return {
    summary,
    findings,
    missingInformation,
    limitations: Array.from(new Set(limitations)),
  };
}

function resolveSnapshotPath(snapshot, dotPath) {
  const parts = String(dotPath || '').split('.');
  let current = snapshot;
  for (const part of parts) {
    if (!current || typeof current !== 'object' || !(part in current)) {
      return undefined;
    }
    current = current[part];
  }
  return current;
}

function validateFindingsAgainstSnapshot(interpretation, snapshot) {
  const sourcesAvailable = snapshot.dataQuality?.sourcesAvailable ?? 0;

  for (const finding of interpretation.findings) {
    if (sourcesAvailable === 0 && finding.category !== 'data_gap') {
      throw new ApiError(
        502,
        'Advisor cannot emit non-gap findings when snapshot has zero available data sources',
        'INVALID_ADVISOR_EVIDENCE_REFERENCE'
      );
    }

    if (finding.category === 'data_gap') {
      continue;
    }

    const validIds = new Set([
      ...(snapshot.sourceObservationIds || []).map(String),
      ...(snapshot.sourceArtifactIds || []).map(String),
      ...(snapshot._id ? [String(snapshot._id)] : []),
    ]);

    const validKeys = [];
    for (const key of finding.evidenceKeys) {
      if (
        key === 'dataQuality' ||
        key === 'data_gap' ||
        key === 'snapshot_limitations' ||
        validIds.has(String(key))
      ) {
        validKeys.push(key);
        continue;
      }
      const resolved =
        resolveSnapshotPath(snapshot, key) ??
        resolveSnapshotPath(snapshot, `soilMetrics.${key}`) ??
        resolveSnapshotPath(snapshot, `vegetationMetrics.${key}`) ??
        resolveSnapshotPath(snapshot, `terrainMetrics.${key}`);
      if (!resolved || typeof resolved !== 'object') {
        throw new ApiError(
          502,
          `Advisor finding references missing or unavailable snapshot evidence: ${key}`,
          'INVALID_ADVISOR_EVIDENCE_REFERENCE'
        );
      }
      if (resolved.value === null || resolved.value === undefined) {
        // Defer throwing: if another valid key supports this finding, strip the null-valued metric
        continue;
      }
      validKeys.push(key);
    }

    if (validKeys.length === 0) {
      throw new ApiError(
        502,
        `Advisor finding references missing or unavailable snapshot evidence: ${finding.evidenceKeys.join(', ')}`,
        'INVALID_ADVISOR_EVIDENCE_REFERENCE'
      );
    }
    finding.evidenceKeys = validKeys;
  }
}

function assertNoUnsupportedClaims(interpretation) {
  const textToCheck = [
    interpretation.summary,
    ...interpretation.findings.flatMap((f) => [f.title, f.observation, f.rationale, f.guidance]),
  ].join(' ');

  for (const pattern of UNSUPPORTED_CLAIM_PATTERNS) {
    // Allow explicit disclaimers ("cannot replace laboratory soil testing for pH, NPK, or organic carbon")
    const sanitized = textToCheck
      .replace(/cannot replace laboratory soil testing[^.]*\./gi, '')
      .replace(/consider laboratory soil testing[^.]*\./gi, '');
    if (pattern.test(sanitized)) {
      throw new ApiError(
        502,
        'Advisor interpretation contained unsupported soil chemistry or fertility claims',
        'UNSUPPORTED_ADVISOR_CLAIM'
      );
    }
  }
}

function mapSoilHealthLlmOutputToAssessment(llmOutput) {
  const categoryMap = {
    moisture: 'soil_moisture',
    temperature: 'soil_moisture',
    vegetation_cover: 'vegetation_cover',
    bare_soil: 'bare_soil',
    terrain: 'terrain',
    data_gap: 'data_gap',
  };

  return {
    summary: llmOutput.summary.slice(0, 1000),
    findings: llmOutput.findings.map((f) => ({
      category: categoryMap[f.category] || 'data_gap',
      title: f.title.slice(0, 160),
      observation: f.explanation.slice(0, 600),
      rationale: f.explanation.slice(0, 600),
      guidance: f.guidance.join(' ').slice(0, 600),
      confidence: f.severity === 'info' ? 'low' : 'moderate',
      evidenceKeys: f.evidenceRefs,
    })),
    missingInformation: llmOutput.missingInformation,
    limitations: llmOutput.limitations,
  };
}

export async function generateSoilHealthAssessment({
  farmId,
  ownerId,
  forceRefresh = false,
  interpreter = defaultDeterministicInterpreter,
  modelVersion = SOIL_HEALTH_MODEL_VERSION,
  llmInvoker = null,
  fetchImpl = null,
  llmConfigOverride = null,
}) {
  const farm = await verifyFarmOwnership(farmId, ownerId);

  if (!farm.currentBoundaryId) {
    throw new ApiError(
      400,
      'A confirmed boundary is required before generating a Soil Health assessment',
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
    throw new ApiError(
      404,
      'Current Shared Farm Intelligence snapshot not found',
      'INTELLIGENCE_SNAPSHOT_NOT_FOUND'
    );
  }

  const hasAnyProviderKey =
    (env.llm?.enabled && env.llm?.apiKey) ||
    (env.llm?.gemini?.enabled && env.llm?.gemini?.apiKey);

  const envLlmReady =
    hasAnyProviderKey &&
    (env.nodeEnv !== 'test' || process.env.OPENROUTER_LIVE_TEST === 'true');

  const llmActive = Boolean(
    interpreter === defaultDeterministicInterpreter &&
      (llmInvoker || fetchImpl || llmConfigOverride || envLlmReady)
  );

  const hashModelVersion = llmActive
    ? `${modelVersion}:${SOIL_HEALTH_PROMPT_VERSION}:${SOIL_HEALTH_SCHEMA_VERSION}`
    : modelVersion;

  const dependencyHash = computeSoilHealthDependencyHash({
    boundaryVersion: snapshot.boundaryVersion,
    snapshotVersion: snapshot.snapshotVersion,
    processingVersion: SOIL_HEALTH_PROCESSING_VERSION,
    modelVersion: hashModelVersion,
  });

  if (!forceRefresh) {
    const cached = await FarmBaseline.findOne({
      farmId: farm._id,
      dependencyHash,
      status: 'completed',
    })
      .sort({ version: -1 })
      .lean();

    if (cached) {
      return { assessment: cached, cached: true };
    }
  }

  const lockKey = `${farm._id}:${dependencyHash}:${forceRefresh ? 'refresh' : 'cached'}`;
  if (inFlightAssessments.has(lockKey)) {
    return inFlightAssessments.get(lockKey);
  }

  const workPromise = (async () => {
    const advisorRun = llmActive
      ? await AdvisorRun.create({
          farmId: farm._id,
          advisorType: 'soil_health',
          snapshotId: snapshot._id,
          dependencyHash,
          status: 'RUNNING',
          startedAt: new Date(),
        })
      : null;

    try {
      const metrics = computeDeterministicSoilHealthMetrics(snapshot);
      let rawInterpretation;
      let llmFarmerPresentation = null;
      let resolvedModelVersion = modelVersion;

      if (llmActive) {
        const invokeFn = llmInvoker || invokeSoilHealthLlm;
        const llmResponse = await invokeFn({
          snapshot,
          farmId: String(farm._id),
          advisorRunId: advisorRun ? String(advisorRun._id) : null,
          fetchImpl,
          configOverride: llmConfigOverride,
        });
        rawInterpretation = mapSoilHealthLlmOutputToAssessment(llmResponse.output);
        llmFarmerPresentation = llmResponse.output?.farmerPresentation || null;
        resolvedModelVersion =
          llmResponse.telemetry?.actualModel ||
          llmResponse.telemetry?.configuredModel ||
          'openrouter/free';
      } else {
        rawInterpretation = await interpreter(snapshot, metrics);
      }

      const validated = soilHealthInterpretationSchema.parse(rawInterpretation);
      assertNoUnsupportedClaims(validated);
      validateFindingsAgainstSnapshot(validated, snapshot);

      const fallbackPresentation = buildSoilHealthFarmerPresentation({
        assessment: {
          assessmentStatus: metrics.assessmentStatus,
          summary: {
            text: validated.summary,
            missingInformation: validated.missingInformation,
          },
          findings: validated.findings,
          limitations: validated.limitations,
        },
        snapshot,
      });
      const farmerPresentation = mergeFarmerPresentation(
        llmFarmerPresentation,
        fallbackPresentation
      );

      const latestAssessment = await FarmBaseline.findOne({ farmId: farm._id })
        .sort({ version: -1 })
        .select('version')
        .lean();
      const nextVersion = latestAssessment ? latestAssessment.version + 1 : 1;

      const created = await FarmBaseline.create({
        farmId: farm._id,
        boundaryId: snapshot.boundaryId,
        boundaryVersion: snapshot.boundaryVersion,
        intelligenceSnapshotId: snapshot._id,
        intelligenceSnapshotVersion: snapshot.snapshotVersion,
        dependencyHash,
        version: nextVersion,
        status: 'completed',
        assessmentStatus: metrics.assessmentStatus,
        observationIds: snapshot.sourceObservationIds || [],
        evidenceReferences: {
          observationIds: snapshot.sourceObservationIds || [],
          artifactIds: snapshot.sourceArtifactIds || [],
        },
        metrics,
        summary: {
          text: validated.summary,
          missingInformation: validated.missingInformation,
        },
        findings: validated.findings,
        limitations: validated.limitations,
        farmerPresentation,
        processingVersion: SOIL_HEALTH_PROCESSING_VERSION,
        modelVersion: resolvedModelVersion,
        generatedAt: new Date(),
      });

      if (advisorRun) {
        advisorRun.status = 'COMPLETED';
        advisorRun.completedAt = new Date();
        await advisorRun.save();
      }

      return { assessment: created.toObject(), cached: false };
    } catch (err) {
      if (advisorRun) {
        advisorRun.status = 'FAILED';
        advisorRun.error = err.message;
        advisorRun.completedAt = new Date();
        await advisorRun.save();
      }
      throw err;
    }
  })();

  inFlightAssessments.set(lockKey, workPromise);
  try {
    return await workPromise;
  } finally {
    inFlightAssessments.delete(lockKey);
  }
}

export async function getLatestSoilHealthAssessment(farmId, ownerId) {
  await verifyFarmOwnership(farmId, ownerId);
  const latest = await FarmBaseline.findOne({ farmId, status: 'completed' })
    .sort({ version: -1 })
    .lean();

  if (!latest) {
    throw new ApiError(
      404,
      'No Soil Health assessment has been generated for this farm yet',
      'ASSESSMENT_NOT_FOUND'
    );
  }
  if (!latest.farmerPresentation) {
    latest.farmerPresentation = buildSoilHealthFarmerPresentation({ assessment: latest });
  }
  return latest;
}

export async function listSoilHealthAssessments(farmId, ownerId) {
  await verifyFarmOwnership(farmId, ownerId);
  const rows = await FarmBaseline.find({ farmId }).sort({ version: -1 }).lean();
  return rows.map((row) =>
    row.farmerPresentation
      ? row
      : { ...row, farmerPresentation: buildSoilHealthFarmerPresentation({ assessment: row }) }
  );
}
