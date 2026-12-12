import axios from 'axios';
import { appConfig } from '@/lib/config';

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

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status || 500;
    const payload = error.response?.data?.error;
    const message =
      payload?.message || error.message || 'Unable to communicate with Krishimitra server.';
    const code = payload?.code || 'NETWORK_ERROR';
    return Promise.reject(new ApiClientError(message, status, code, payload?.details));
  }
);

