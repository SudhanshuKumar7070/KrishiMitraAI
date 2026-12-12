import { apiClient } from './apiClient';
import type { FarmBaseline } from '@/types/farm';

export const baselinesService = {
  async createBaselineJob(farmId: string, boundaryId?: string): Promise<FarmBaseline> {
    const res = await apiClient.post<{ success: boolean; data: FarmBaseline }>(
      `/farms/${farmId}/baseline-jobs`,
      boundaryId ? { boundaryId } : {},
      { timeout: 30000 }
    );
    return res.data.data;
  },

  async listBaselines(farmId: string): Promise<FarmBaseline[]> {
    const res = await apiClient.get<{ success: boolean; data: FarmBaseline[] }>(
      `/farms/${farmId}/baselines`
    );
    return res.data.data;
  },

  async getBaselineJob(farmId: string, jobId: string): Promise<FarmBaseline> {
    const res = await apiClient.get<{ success: boolean; data: FarmBaseline }>(
      `/farms/${farmId}/baseline-jobs/${jobId}`
    );
    return res.data.data;
  },
};

