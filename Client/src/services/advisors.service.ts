import { apiClient } from './apiClient';

export interface AdvisorCatalog {
  companionCrops: string[];
  rotationCrops: string[];
  restorationFocusAreas: Array<{ value: string; label: string }>;
  seasons: string[];
}

export interface FarmerDataExplanationItem {
  metricKey: string;
  label: string;
  valueDisplay: string;
  sourceType: 'measured' | 'provider_observation' | 'derived' | 'modelled' | 'simulated' | 'unavailable';
  explanation: string;
}

export interface FarmerPresentation {
  language?: 'en' | 'hi';
  recommendationTitle: string;
  recommendationSummary: string;
  whyThisHelps?: string;
  farmDataExplanation?: FarmerDataExplanationItem[];
  actionSteps?: string[];
  limitations?: string[];
  evidenceReferences?: string[];
}

export interface SoilHealthAssessment {
  _id: string;
  version: number;
  status: string;
  assessmentStatus: string;
  modelVersion?: string;
  summary?: {
    text?: string;
    missingInformation?: string[];
  };
  findings?: Array<{
    category: string;
    title: string;
    observation: string;
    guidance: string;
    confidence: string;
    evidenceKeys: string[];
  }>;
  limitations?: string[];
  farmerPresentation?: FarmerPresentation | null;
  generatedAt: string;
}

export interface AdvisorRecommendationRecord<T = Record<string, unknown>> {
  _id: string;
  advisorType: 'companion_planting' | 'crop_rotation' | 'soil_restoration';
  version: number;
  status: 'completed' | 'insufficient_evidence';
  validityStatus: 'valid' | 'stale' | 'superseded';
  knowledgeBaseVersion: string;
  modelVersion?: string | null;
  result: T;
  generatedAt: string;
}

export interface LatestRecommendationEnvelope<T = Record<string, unknown>> {
  recommendation: AdvisorRecommendationRecord<T>;
  isCurrent: boolean;
  regenerationRequired: boolean;
}

const ADVISOR_REQUEST_TIMEOUT_MS = 50000;

export const advisorsService = {
  // 1. Soil Health Advisor
  async generateSoilHealth(farmId: string, forceRefresh = false): Promise<{ cached: boolean; data: SoilHealthAssessment }> {
    const res = await apiClient.post<{ success: boolean; cached: boolean; data: SoilHealthAssessment }>(
      `/farms/${farmId}/soil-health/assessments`,
      { forceRefresh },
      { timeout: ADVISOR_REQUEST_TIMEOUT_MS }
    );
    return { cached: res.data.cached, data: res.data.data };
  },
  async getLatestSoilHealth(farmId: string): Promise<SoilHealthAssessment> {
    const res = await apiClient.get<{ success: boolean; data: SoilHealthAssessment }>(
      `/farms/${farmId}/soil-health/assessments/latest`
    );
    return res.data.data;
  },
  async getSoilHealthHistory(farmId: string): Promise<SoilHealthAssessment[]> {
    const res = await apiClient.get<{ success: boolean; data: SoilHealthAssessment[] }>(
      `/farms/${farmId}/soil-health/assessments`
    );
    return res.data.data;
  },

  // 2. Companion Planting Advisor
  async generateCompanionPlanting(
    farmId: string,
    payload: { cropName?: string; cropCycleId?: string; season?: string; forceRefresh?: boolean }
  ): Promise<{ cached: boolean; data: AdvisorRecommendationRecord }> {
    const res = await apiClient.post<{ success: boolean; cached: boolean; data: AdvisorRecommendationRecord }>(
      `/farms/${farmId}/companion-planting/recommendations`,
      payload,
      { timeout: ADVISOR_REQUEST_TIMEOUT_MS }
    );
    return { cached: res.data.cached, data: res.data.data };
  },
  async getLatestCompanionPlanting(farmId: string): Promise<LatestRecommendationEnvelope> {
    const res = await apiClient.get<{ success: boolean; data: LatestRecommendationEnvelope }>(
      `/farms/${farmId}/companion-planting/recommendations/latest`
    );
    return res.data.data;
  },
  async getCompanionPlantingHistory(farmId: string): Promise<AdvisorRecommendationRecord[]> {
    const res = await apiClient.get<{ success: boolean; data: AdvisorRecommendationRecord[] }>(
      `/farms/${farmId}/companion-planting/recommendations`
    );
    return res.data.data;
  },

  // 3. Crop Rotation Advisor
  async generateCropRotation(
    farmId: string,
    payload: { currentCrop?: string; season?: string; forceRefresh?: boolean }
  ): Promise<{ cached: boolean; data: AdvisorRecommendationRecord }> {
    const res = await apiClient.post<{ success: boolean; cached: boolean; data: AdvisorRecommendationRecord }>(
      `/farms/${farmId}/crop-rotation/recommendations`,
      payload,
      { timeout: ADVISOR_REQUEST_TIMEOUT_MS }
    );
    return { cached: res.data.cached, data: res.data.data };
  },
  async getLatestCropRotation(farmId: string): Promise<LatestRecommendationEnvelope> {
    const res = await apiClient.get<{ success: boolean; data: LatestRecommendationEnvelope }>(
      `/farms/${farmId}/crop-rotation/recommendations/latest`
    );
    return res.data.data;
  },
  async getCropRotationHistory(farmId: string): Promise<AdvisorRecommendationRecord[]> {
    const res = await apiClient.get<{ success: boolean; data: AdvisorRecommendationRecord[] }>(
      `/farms/${farmId}/crop-rotation/recommendations`
    );
    return res.data.data;
  },

  // 4. Soil Restoration Advisor
  async generateSoilRestoration(
    farmId: string,
    payload: { focusArea?: string; forceRefresh?: boolean }
  ): Promise<{ cached: boolean; data: AdvisorRecommendationRecord }> {
    const res = await apiClient.post<{ success: boolean; cached: boolean; data: AdvisorRecommendationRecord }>(
      `/farms/${farmId}/soil-restoration/recommendations`,
      payload,
      { timeout: ADVISOR_REQUEST_TIMEOUT_MS }
    );
    return { cached: res.data.cached, data: res.data.data };
  },
  async getLatestSoilRestoration(farmId: string): Promise<LatestRecommendationEnvelope> {
    const res = await apiClient.get<{ success: boolean; data: LatestRecommendationEnvelope }>(
      `/farms/${farmId}/soil-restoration/recommendations/latest`
    );
    return res.data.data;
  },
  async getSoilRestorationHistory(farmId: string): Promise<AdvisorRecommendationRecord[]> {
    const res = await apiClient.get<{ success: boolean; data: AdvisorRecommendationRecord[] }>(
      `/farms/${farmId}/soil-restoration/recommendations`
    );
    return res.data.data;
  },

  async getCatalog(): Promise<AdvisorCatalog> {
    const res = await apiClient.get<{ success: boolean; data: AdvisorCatalog }>(
      '/advisors/catalog'
    );
    return res.data.data;
  },
};
