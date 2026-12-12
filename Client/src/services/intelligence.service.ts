import { apiClient } from './apiClient';

export interface IntelligenceMetric {
  value: number | null;
  unit?: string;
  dataType?: string;
  source?: string;
  spatialResolution?: string | null;
  observedAt?: string;
  interpretationNote?: string;
  metadata?: {
    status?: string;
    [key: string]: unknown;
  };
}

export interface FarmIntelligenceSnapshot {
  _id: string;
  farmId: string;
  boundaryId: string;
  boundaryVersion: number;
  snapshotVersion: number;
  status: 'complete' | 'partial' | 'insufficient_data';
  soilMetrics?: Record<string, IntelligenceMetric>;
  vegetationMetrics?: Record<string, IntelligenceMetric>;
  terrainMetrics?: Record<string, IntelligenceMetric>;
  dataQuality?: {
    sourcesAvailable?: number;
    sourcesExpected?: number;
    hasSoilModelledData?: boolean;
    hasSentinel2Indices?: boolean;
    hasDemTerrain?: boolean;
  };
  limitations?: string[];
  processingVersion?: string;
  generatedAt: string;
}

export interface IntelligenceJobAccepted {
  jobId: string;
  queueName: string;
  farmId: string;
  boundaryId: string;
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'PARTIAL_SUCCESS' | 'FAILED';
  snapshotId?: string | null;
  snapshotVersion?: number | null;
  failedReason?: string | null;
}

export const TERMINAL_JOB_STATUSES = new Set(['COMPLETED', 'PARTIAL_SUCCESS', 'FAILED']);

export const intelligenceService = {
  async generateSnapshot(
    farmId: string,
    options: { forceRefresh?: boolean; idempotencyKey?: string } = {}
  ): Promise<IntelligenceJobAccepted> {
    const res = await apiClient.post<{ success: boolean; data: IntelligenceJobAccepted }>(
      `/farms/${farmId}/intelligence`,
      options
    );
    return res.data.data;
  },

  async getJobStatus(farmId: string, jobId: string): Promise<IntelligenceJobAccepted> {
    const res = await apiClient.get<{ success: boolean; data: IntelligenceJobAccepted }>(
      `/farms/${farmId}/intelligence/jobs/${encodeURIComponent(jobId)}`
    );
    return res.data.data;
  },

  async getCurrentSnapshot(farmId: string): Promise<FarmIntelligenceSnapshot> {
    const res = await apiClient.get<{ success: boolean; data: FarmIntelligenceSnapshot }>(
      `/farms/${farmId}/intelligence/current`
    );
    return res.data.data;
  },

  async getSnapshotHistory(farmId: string): Promise<FarmIntelligenceSnapshot[]> {
    const res = await apiClient.get<{ success: boolean; data: FarmIntelligenceSnapshot[] }>(
      `/farms/${farmId}/intelligence/history`
    );
    return res.data.data;
  },
};
