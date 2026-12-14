import { apiClient } from './apiClient';
import {
  clearAuthSession,
  saveAuthSession,
  type AuthSession,
  type AuthUser,
} from '@/lib/authStorage';

export const authService = {
  async register(payload: {
    name: string;
    phone: string;
    password: string;
  }): Promise<AuthSession> {
    const res = await apiClient.post<{ success: boolean; data: AuthSession }>(
      '/auth/register',
      payload
    );
    saveAuthSession(res.data.data);
    return res.data.data;
  },

  async login(payload: { phone: string; password: string }): Promise<AuthSession> {
    const res = await apiClient.post<{ success: boolean; data: AuthSession }>(
      '/auth/login',
      payload
    );
    saveAuthSession(res.data.data);
    return res.data.data;
  },

  async logout(): Promise<void> {
    try {
      await apiClient.post('/auth/logout');
    } catch {
      // Clear local session even if server logout fails
    } finally {
      clearAuthSession();
    }
  },

  async me(): Promise<AuthUser> {
    const res = await apiClient.get<{ success: boolean; data: AuthUser }>('/auth/me');
    return res.data.data;
  },
};
