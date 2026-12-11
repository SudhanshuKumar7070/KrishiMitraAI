import { apiClient } from './apiClient';
import type { Farm, FarmDetails, LocationResolutionResult } from '@/types/farm';

export interface CreateFarmPayload {
  name: string;
  description?: string;
}

export interface UpdateFarmPayload {
  name?: string;
  description?: string;
  status?: 'draft' | 'active' | 'inactive';
}

export const farmsService = {
  async listFarms(): Promise<Farm[]> {
    const res = await apiClient.get<{ success: boolean; data: Farm[] }>('/farms');
    return res.data.data;
  },

  async getFarmById(farmId: string): Promise<FarmDetails> {
    const res = await apiClient.get<{ success: boolean; data: FarmDetails }>(`/farms/${farmId}`);
    return res.data.data;
  },

  async createFarm(payload: CreateFarmPayload): Promise<Farm> {
    const res = await apiClient.post<{ success: boolean; data: Farm }>('/farms', payload);
    return res.data.data;
  },

  async updateFarm(farmId: string, payload: UpdateFarmPayload): Promise<Farm> {
    const res = await apiClient.patch<{ success: boolean; data: Farm }>(`/farms/${farmId}`, payload);
    return res.data.data;
  },

  async resolveLocation(payload: {
    latitude: number;
    longitude: number;
    accuracyMeters?: number;
  }): Promise<LocationResolutionResult> {
    const res = await apiClient.post<{ success: boolean; data: LocationResolutionResult }>(
      '/farms/resolve-location',
      payload
    );
    return res.data.data;
  },
};

