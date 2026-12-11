import { apiClient } from './apiClient';

export interface ProviderOutcome {
  status: 'pending' | 'completed' | 'no_data' | 'reused' | 'failed';
  message?: string;
  errorCode?: string | null;
  retryable?: boolean;
}

export interface InformationGatheringRun {
  _id: string;
  farmId: string;
  boundaryId: string;
  boundaryVersion: number;
  requestId?: string;
  status: 'PENDING' | 'RUNNING' | 'PARTIAL_SUCCESS' | 'COMPLETED' | 'FAILED' | 'RETRYING';
  providerOutcomes: {
    sentinel2: ProviderOutcome;
    agroMonitoring: ProviderOutcome;
    copernicusDem: ProviderOutcome;
  };
  createdAt: string;
  completedAt?: string | null;
}

export interface StartCollectionAccepted {
  runId: string;
  jobId: string;
  requestId: string;
  idempotencyKey?: string;
  farmId: string;
  boundaryId: string;
  boundaryVersion: number;
  status: InformationGatheringRun['status'];
  providerOutcomes?: InformationGatheringRun['providerOutcomes'];
}

export const TERMINAL_RUN_STATUSES = new Set(['COMPLETED', 'PARTIAL_SUCCESS', 'FAILED']);

export const informationGatheringService = {
  async startCollection(
    farmId: string,
    options: { boundaryId?: string; forceRefresh?: boolean; idempotencyKey?: string } = {}
  ): Promise<{ reused: boolean; data: StartCollectionAccepted }> {
    const res = await apiClient.post<{
      success: boolean;
      reused?: boolean;
      data: StartCollectionAccepted;
    }>(`/farms/${farmId}/information-gathering`, options);
    return { reused: Boolean(res.data.reused), data: res.data.data };
  },

  async getRunById(farmId: string, runId: string): Promise<InformationGatheringRun> {
    const res = await apiClient.get<{ success: boolean; data: InformationGatheringRun }>(
      `/farms/${farmId}/information-gathering/${runId}`
    );
    return res.data.data;
  },

  async getLatestRun(farmId: string): Promise<InformationGatheringRun> {
    const res = await apiClient.get<{ success: boolean; data: InformationGatheringRun }>(
      `/farms/${farmId}/information-gathering/latest`
    );
    return res.data.data;
  },
};
