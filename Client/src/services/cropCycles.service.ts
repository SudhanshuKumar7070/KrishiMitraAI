import { apiClient } from './apiClient';

export interface CropCycle {
  _id: string;
  farmId: string;
  boundaryId: string;
  cropName: string;
  cropFamily?: string;
  plantingDate: string;
  expectedHarvestDate?: string | null;
  season?: string | null;
  status: 'planned' | 'active' | 'harvested' | 'cancelled';
  createdAt: string;
}

export interface CreateCropCyclePayload {
  cropName: string;
  cropFamily?: string;
  plantingDate: string;
  expectedHarvestDate?: string;
  season?: string;
  status?: 'planned' | 'active' | 'harvested' | 'cancelled';
}

export const cropCyclesService = {
  async listCropCycles(farmId: string): Promise<CropCycle[]> {
    const res = await apiClient.get<{ success: boolean; data: CropCycle[] }>(
      `/farms/${farmId}/crop-cycles`
    );
    return res.data.data;
  },

  async createCropCycle(farmId: string, payload: CreateCropCyclePayload): Promise<CropCycle> {
    const res = await apiClient.post<{ success: boolean; data: CropCycle }>(
      `/farms/${farmId}/crop-cycles`,
      payload
    );
    return res.data.data;
  },

  async updateCropCycleStatus(
    farmId: string,
    cycleId: string,
    status: 'planned' | 'active' | 'harvested' | 'cancelled'
  ): Promise<CropCycle> {
    const res = await apiClient.patch<{ success: boolean; data: CropCycle }>(
      `/farms/${farmId}/crop-cycles/${cycleId}`,
      { status }
    );
    return res.data.data;
  },
};
