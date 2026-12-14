import axios, { type AxiosRequestConfig } from 'axios';
import { appConfig } from '@/lib/config';
import {
  clearAuthSession,
  getAuthSession,
  saveAuthSession,
  type AuthSession,
} from '@/lib/authStorage';

export class ApiClientError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(message: string, status = 500, code = 'API_ERROR', details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const apiClient = axios.create({
  baseURL: appConfig.apiUrl,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 30000,
});

apiClient.interceptors.request.use((config) => {
  const session = getAuthSession();
  if (session?.accessToken) {
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${session.accessToken}`;
  }
  return config;
});

let refreshPromise: Promise<AuthSession | null> | null = null;

async function refreshSession(): Promise<AuthSession | null> {
  if (refreshPromise) return refreshPromise;

  const current = getAuthSession();
  if (!current?.refreshToken) {
    return null;
  }

  refreshPromise = axios
    .post<{ success: boolean; data: AuthSession }>(`${appConfig.apiUrl}/auth/refresh`, {
      refreshToken: current.refreshToken,
    })
    .then((res) => {
      const nextSession = res.data.data;
      saveAuthSession(nextSession);
      return nextSession;
    })
    .catch(() => {
      clearAuthSession();
      return null;
    })
    .finally(() => {
      refreshPromise = null;
    });

  return refreshPromise;
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config as (AxiosRequestConfig & { _retry?: boolean }) | undefined;
    const status = error.response?.status || 500;
    const reqUrl = String(originalRequest?.url || '');
    const isAuthRoute =
      reqUrl.includes('/auth/login') ||
      reqUrl.includes('/auth/register') ||
      reqUrl.includes('/auth/refresh');

    if (status === 401 && originalRequest && !originalRequest._retry && !isAuthRoute) {
      originalRequest._retry = true;
      const nextSession = await refreshSession();
      if (nextSession?.accessToken) {
        originalRequest.headers = originalRequest.headers || {};
        originalRequest.headers.Authorization = `Bearer ${nextSession.accessToken}`;
        return apiClient(originalRequest);
      }

      if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
        window.location.href = '/login';
      }
    }

    const payload = error.response?.data?.error;
    const message =
      payload?.message || error.message || 'Unable to communicate with Krishimitra server.';
    const code = payload?.code || 'NETWORK_ERROR';
    return Promise.reject(new ApiClientError(message, status, code, payload?.details));
  }
);
