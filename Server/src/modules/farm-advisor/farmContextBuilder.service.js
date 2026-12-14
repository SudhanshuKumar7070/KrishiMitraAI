import { Farm } from '../farms/farm.model.js';
import { FarmBoundary } from '../boundaries/farmBoundary.model.js';
import { FarmCropCycle } from '../crop-cycles/farmCropCycle.model.js';
import { AdvisorRecommendation } from '../advisors/advisorRecommendation.model.js';
import { FarmIntelligenceSnapshot } from '../intelligence/farmIntelligenceSnapshot.model.js';
import { Conversation } from '../conversations/conversation.model.js';
import { Message } from '../messages/message.model.js';

/**
 * Farm Context Builder
 * Responsible for collecting relevant information about a farm and
 * preparing a structured context for the Farm Advisor.
 *
 * Follows the precedence:
 * 1. Current authoritative structured farm records
 * 2. Latest valid Farm Intelligence snapshot
 * 3. Active and historical crop-cycle records
 * 4. Confirmed farmer-provided constraints/preferences
 * 5. Recent conversation history
 * 6. Previous advisor recommendations
 * 7. General agricultural knowledge
 *
 * Older conversational statements and recommendations must never
 * override newer structured farm records.
 */

const RECENT_MESSAGE_LIMIT = 10;

/**
 * Builds the complete farm context object for the Farm Advisor.
 *
 * @param {mongoose.Types.ObjectId} farmId - The farm identifier
 * @param {string} ownerId - The authenticated owner identifier
 * @param {Object} [options] - Optional parameters
 * @param {number} [options.recentMessageLimit] - Override default recent message limit
 * @returns {Promise<Object>} Structured context object
 */
export async function buildFarmContext(farmId, ownerId, options = {}) {
  const recentMessageLimit = options.recentMessageLimit || RECENT_MESSAGE_LIMIT;

  // ============================================================
  // A. Farm profile (authoritative structured records)
  // ============================================================
  const farm = await Farm.findById(farmId).lean();
  if (!farm) {
    throw new Error('Farm not found');
  }

  // Verify ownership
  if (String(farm.ownerId) !== String(ownerId)) {
    throw new Error('Farm owner mismatch');
  }

  // Farm profile - only include confirmed/essential info
  const farmProfile = {
    farmId: farm._id,
    farmName: farm.name || 'Unnamed farm',
    description: farm.description || null,
    // Confirmed boundary reference - only include if confirmed
    confirmedBoundary: farm.currentBoundaryId
      ? {
          boundaryId: farm.currentBoundaryId,
          // We cannot fetch full boundary here to avoid circular deps,
          // but the reference is authoritative
        }
      : null,
  };

  // Area and location info if available from boundary
  if (farm.currentBoundaryId) {
    const boundary = await FarmBoundary.findById(farm.currentBoundaryId)
      .select('version areaSqMeters perimeterMeters status confirmedAt')
      .lean();
    farmProfile.boundaryAvailable = Boolean(boundary);
    if (boundary) {
      farmProfile.confirmedBoundary = {
        boundaryId: boundary._id,
        version: boundary.version,
        areaSqMeters: boundary.areaSqMeters,
        areaHectares:
          typeof boundary.areaSqMeters === 'number'
            ? Number((boundary.areaSqMeters / 10000).toFixed(4))
            : null,
        perimeterMeters: boundary.perimeterMeters,
        status: boundary.status,
        confirmedAt: boundary.confirmedAt,
      };
    }
  } else {
    farmProfile.boundaryAvailable = false;
  }

  // ============================================================
  // B. Farm Intelligence (latest valid snapshot)
  // ============================================================
  let intelligence = {
    snapshotVersion: null,
    freshness: null,
    dataQuality: null,
    metrics: {},
    evidence: [],
    warning: null,
  };

  // Fetch the latest valid Farm Intelligence snapshot for this farm
  // Prefer the most recent complete or partial snapshot by version and generatedAt
  const latestSnapshot = await FarmIntelligenceSnapshot.findOne({
    farmId,
    status: { $in: ['complete', 'partial'] },
  })
    .sort({ snapshotVersion: -1, generatedAt: -1 })
    .lean();

  if (latestSnapshot) {
    // Map actual schema fields - never invent or fabricate values
    // soilMetrics, vegetationMetrics, terrainMetrics are Mixed types;
    // may have nested properties or be null/undefined
    const { soilMetrics, vegetationMetrics, terrainMetrics, dataQuality, limitations, status, generatedAt, snapshotVersion } =
      latestSnapshot;

    // Compute freshness from generation timestamp
    const generatedDate = generatedAt ? new Date(generatedAt) : null;
    const now = new Date();
    let freshness = null;
    if (generatedDate) {
      const diffHours = (now - generatedDate) / (1000 * 60 * 60);
      if (diffHours < 1) {
        freshness = 'very_recent';
      } else if (diffHours < 24) {
        freshness = 'recent';
      } else if (diffHours < 168) { // 7 days
        freshness = 'within_week';
      } else if (diffHours < 720) { // 30 days
        freshness = 'within_month';
      } else {
        freshness = 'stale';
      }
    }

    // Build metrics object - only include properties that actually exist
    // and have non-null values. Do not invent or default to zero.
    const metrics = {};
    const evidence = [];

    // Helper to safely extract a value from a Mixed-type object
    const safeGet = (obj, dotPath) => {
      if (!obj || typeof obj !== 'object') return null;
      const parts = dotPath.split('.');
      let current = obj;
      for (const part of parts) {
        if (current === null || current === undefined || typeof current !== 'object') return null;
        current = current[part];
      }
      return current; // could be null/undefined/number/string
    };

    // Soil metrics - copy relevant sub-fields if they exist
    if (soilMetrics) {
      // Common soil metric properties from the schema
      const soilKeys = ['soilMoisture', 'surfaceTemperature', 'soilTemperature10cm'];
      for (const key of soilKeys) {
        const val = safeGet(soilMetrics, key);
        if (val !== null && val !== undefined) {
          metrics[key] = val;
          evidence.push(`soilMetrics.${key}`);
        }
      }
    }

    // Vegetation metrics - copy relevant sub-fields if they exist
    if (vegetationMetrics) {
      const vegKeys = ['ndvi', 'savi', 'bsi', 'ndmi'];
      for (const key of vegKeys) {
        const val = safeGet(vegetationMetrics, key);
        if (val !== null && val !== undefined) {
          metrics[key] = val;
          evidence.push(`vegetationMetrics.${key}`);
        }
      }
    }

    // Terrain metrics
    if (terrainMetrics) {
      const terrainKeys = ['elevation', 'slope', 'aspect'];
      for (const key of terrainKeys) {
        const val = safeGet(terrainMetrics, key);
        if (val !== null && val !== undefined) {
          metrics[key] = val;
          evidence.push(`terrainMetrics.${key}`);
        }
      }
    }

    // Data quality - track available sources
    if (dataQuality) {
      // dataQuality is Mixed type; check for sourcesAvailable
      const sourcesAvailable = safeGet(dataQuality, 'sourcesAvailable');
      const sourcesExpected = safeGet(dataQuality, 'sourcesExpected');
      if (sourcesAvailable !== null && sourcesAvailable !== undefined) {
        intelligence.dataQuality = {
          sourcesAvailable,
          sourcesExpected: sourcesExpected !== null && sourcesExpected !== undefined ? sourcesExpected : 3,
        };
        evidence.push('dataQuality.sourcesAvailable');
      }
    }

    // Limitations - record what the snapshot itself flags
    if (limitations && limitations.length > 0) {
      limitations.forEach((lim) => evidence.push(`limitation: ${lim}`));
    }

    // Populate intelligence object with actual snapshot data
    intelligence = {
      snapshotVersion: snapshotVersion || null,
      freshness,
      dataQuality: intelligence.dataQuality || null,
      metrics,
      evidence,
      warning: null, // Actual data loaded, no generic warning
    };

    // Record warning if snapshot status is not 'complete'
    if (status !== 'complete') {
      intelligence.warning = `Snapshot status is '${status}'`;
    }
  } else {
    intelligence.warning = 'No Farm Intelligence snapshot with status "complete" available for this farm';
  }

  // ============================================================
  // C. Crop history (active and harvested cycles)
  // ============================================================
  const cropHistory = {
    activeCrops: [],
    previousCrops: [],
  };

  // Retrieve crop cycles for this farm
  // Get active/ongoing cycles first
  const activeCycles = await FarmCropCycle.find({
    farmId,
    status: 'active',
  })
    .sort({ plantingDate: -1 })
    .limit(5)
    .lean();

  // Get recently harvested cycles
  const harvestedCycles = await FarmCropCycle.find({
    farmId,
    status: 'harvested',
  })
    .sort({ plantingDate: -1 })
    .limit(5)
    .lean();

  // Transform active cycles
  activeCycles.forEach((cycle) => {
    cropHistory.activeCrops.push({
      cropName: cycle.cropName,
      cropFamily: cycle.cropFamily || 'unspecified',
      plantingDate: cycle.plantingDate,
      expectedHarvestDate: cycle.expectedHarvestDate,
      season: cycle.season || '',
      dataType: cycle.dataType || 'farmer_reported',
    });
  });

  // Transform harvested cycles (most recent first)
  harvestedCycles.forEach((cycle) => {
    cropHistory.previousCrops.push({
      cropName: cycle.cropName,
      cropFamily: cycle.cropFamily || 'unspecified',
      plantingDate: cycle.plantingDate,
      harvestDate: cycle.expectedHarvestDate,
      season: cycle.season || '',
      status: cycle.status,
      dataType: cycle.dataType || 'farmer_reported',
    });
  });

  // Limit the total history to avoid overwhelming the LLM
  // Keep last 2 active + last 3 harvested
  if (cropHistory.activeCrops.length > 2) {
    cropHistory.activeCrops = cropHistory.activeCrops.slice(0, 2);
  }
  if (cropHistory.previousCrops.length > 3) {
    cropHistory.previousCrops = cropHistory.previousCrops.slice(0, 3);
  }

  // ============================================================
  // D. Previous advisor recommendations (farm-scoped)
  // ============================================================
  const previousRecommendations = [];

  try {
    // Get recent recommendations across advisor types
    const recommendations = await AdvisorRecommendation.find({
      farmId,
      status: 'completed',
    })
      .sort({ generatedAt: -1 })
      .limit(5)
      .lean();

    recommendations.forEach((rec) => {
      // Only include recommendations that are not stale/superseded
      if (rec.validityStatus !== 'stale' && rec.validityStatus !== 'superseded') {
        previousRecommendations.push({
          advisorType: rec.advisorType,
          version: rec.version,
          generatedAt: rec.generatedAt,
          validityStatus: rec.validityStatus,
          // Include a brief summary based on advisor type
          summary: getRecommendationSummary(rec.advisorType, rec.result),
        });
      }
    });
  } catch (err) {
    // Advisor recommendations table may be empty; not a failure
    previousRecommendations.error = 'Could not load recommendations';
  }

  // ============================================================
  // E. Recent conversation history (bounded)
  // ============================================================
  const conversation = {
    recentMessages: [],
  };

  try {
    // Get the current conversation(s) for this farm+owner
    const conversations = await Conversation.find({
      farmId,
      ownerId,
    })
      .lean();

    if (conversations.length > 0) {
      // Use the most recent conversation
      const currentConversation = conversations[0];

      // Retrieve recent completed messages, excluding failed assistant generations
      const recentMessages = await Message.find({
        conversationId: currentConversation._id,
        generationStatus: 'completed',
      })
        .sort({ createdAt: -1 })
        .limit(recentMessageLimit)
        .lean();

      // Reverse to chronological order (oldest first in the window)
      conversation.recentMessages = recentMessages
        .reverse()
        .map((msg) => ({
          role: msg.role,
          content: msg.content,
          createdAt: msg.createdAt,
        }));
    }
  } catch (err) {
    // Conversation table may be empty; not a failure
    conversation.error = 'Could not load conversation history';
  }

  // ============================================================
  // F. Context metadata
  // ============================================================
  const now = new Date();

  const availableSources = [];
  const missingSources = [];

  // Track what's available vs missing
  if (farm.currentBoundaryId) {
    availableSources.push('confirmed_boundary');
  } else {
    missingSources.push('confirmed_boundary');
  }

  if (intelligence.snapshotVersion && intelligence.snapshotVersion !== 'unknown') {
    availableSources.push('farm_intelligence_snapshot');
  } else {
    missingSources.push('farm_intelligence_snapshot');
  }

  if (cropHistory.activeCrops.length > 0) {
    availableSources.push('crop_cycles');
  } else {
    missingSources.push('crop_cycles');
  }

  if (previousRecommendations.length > 0) {
    availableSources.push('advisor_recommendations');
  } else {
    missingSources.push('advisor_recommendations');
  }

  // If no data sources at all, add a general warning
  const hasAnyData =
    farm.currentBoundaryId ||
    (intelligence.snapshotVersion && intelligence.snapshotVersion !== 'unknown') ||
    cropHistory.activeCrops.length > 0;

  return {
    // A. Farm profile (authoritative)
    farm: farmProfile,

    // B. Farm Intelligence
    intelligence,

    // C. Crop history
    cropHistory,

    // D. Previous advisor recommendations
    previousRecommendations,

    // E. Recent conversation history
    conversation,

    // F. Context metadata
    contextMetadata: {
      generatedAt: now,
      availableSources,
      missingSources,
      warnings: buildWarningList(
        intelligence.warning,
        farmProfile.description ? null : 'No farm description provided',
        farmProfile.boundaryAvailable ? null : 'No confirmed farm boundary'
      ),
    },
  };
}

/**
 * Builds a list of warnings from the context data.
 */
function buildWarningList(...warnings) {
  return warnings.filter((w) => w !== null && w !== undefined);
}

/**
 * Extracts a human-readable summary from advisor recommendation result.
 * Uses the result structure to generate a concise summary.
 */
function getRecommendationSummary(advisorType, result) {
  if (!result) {
    return null;
  }

  try {
    switch (advisorType) {
      case 'soil_health':
        if (result.summary && typeof result.summary === 'object') {
          return {
            status: result.summary.assessmentStatus,
            findingsCount: result.findings ? result.findings.length : 0,
          };
        }
        return { status: result.summary || null, findingsCount: 0 };

      case 'companion_planting':
        if (result.recommendations && Array.isArray(result.recommendations)) {
          const first = result.recommendations[0];
          if (first && first.companionCrop) {
            return {
              companionCrop: first.companionCrop,
              compatibility: first.compatibilityStatus,
            };
          }
        }
        return { companionCrop: null, compatibility: null };

      case 'crop_rotation':
        if (result.recommendations && Array.isArray(result.recommendations)) {
          const first = result.recommendations[0];
          if (first && first.recommendedNextCrop) {
            return {
              recommendedCrop: first.recommendedNextCrop,
              family: first.recommendedCropFamily,
            };
          }
        }
        return { recommendedCrop: null, family: null };

      case 'soil_restoration':
        if (result.recommendations && Array.isArray(result.recommendations)) {
          const first = result.recommendations[0];
          if (first && first.practiceName) {
            return { practice: first.practiceName };
          }
        }
        return { practice: null };

      default:
        return null;
    }
  } catch (err) {
    return null;
  }
}

/**
 * Gets the current conversation for a farm+owner pair.
 * Used by the message send flow to retrieve conversation context.
 *
 * @param {mongoose.Types.ObjectId} farmId
 * @param {string} ownerId
 * @returns {Promise<Object>} Conversation info with recent messages
 */
export async function getConversationContext(farmId, ownerId) {
  // Find conversations for this farm and owner
  const conversations = await Conversation.find({
    farmId,
    ownerId,
  })
    .sort({ updatedAt: -1 })
    .lean();

  if (conversations.length === 0) {
    return {
      conversationId: null,
      recentMessages: [],
      warning: 'No conversations found for this farm',
    };
  }

  const currentConversation = conversations[0];

  // Get recent user messages (completed only, bounded)
  const recentMessages = await Message.find({
    conversationId: currentConversation._id,
    role: 'user',
    generationStatus: 'completed',
  })
    .sort({ createdAt: -1 })
    .limit(RECENT_MESSAGE_LIMIT)
    .lean();

  return {
    conversationId: currentConversation._id,
    recentMessages: recentMessages
      .reverse()
      .map((msg) => ({
        role: msg.role,
        content: msg.content,
        createdAt: msg.createdAt,
      })),
    warning:
      conversations.length > 1
        ? 'Multiple conversations found; using most recent'
        : null,
  };
}