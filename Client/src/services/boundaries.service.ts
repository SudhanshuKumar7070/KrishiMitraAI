import { apiClient } from './apiClient';
import type { Farm, FarmBoundary, GeoJsonPolygon } from '@/types/farm';

export const boundariesService = {
  async createDraftBoundary(
    farmId: string,
    geometry: GeoJsonPolygon
  ): Promise<FarmBoundary> {
    const res = await apiClient.post<{ success: boolean; data: FarmBoundary }>(
      `/farms/${farmId}/boundaries`,
      { geometry, captureMethod: 'manual' }
    );
    return res.data.data;
  },

  async listBoundaries(farmId: string): Promise<FarmBoundary[]> {
    const res = await apiClient.get<{ success: boolean; data: FarmBoundary[] }>(
      `/farms/${farmId}/boundaries`
    );
    return res.data.data;
  },

  async getBoundaryById(farmId: string, boundaryId: string): Promise<FarmBoundary> {
    const res = await apiClient.get<{ success: boolean; data: FarmBoundary }>(
      `/farms/${farmId}/boundaries/${boundaryId}`
    );
    return res.data.data;
  },

  async confirmBoundary(
    farmId: string,
    boundaryId: string
  ): Promise<{ farm: Farm; boundary: FarmBoundary }> {
    const res = await apiClient.post<{
      success: boolean;
      data: { farm: Farm; boundary: FarmBoundary };
    }>(`/farms/${farmId}/boundaries/${boundaryId}/confirm`);
    return res.data.data;
  },
};

