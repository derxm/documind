import axios from 'axios';
import {
  getAccessToken,
  setAccessToken,
  clearAccessToken,
  notifyAuthFailure,
} from './tokenStore.js';

const API_BASE_URL = import.meta.env?.VITE_API_BASE_URL || '/api';
const DEFAULT_TIMEOUT_MS = 15000;
const REFRESH_EXCLUDED_PATHS = ['/auth/login', '/auth/register', '/auth/refresh'];

let refreshPromise = null;

function isRefreshExcludedUrl(url = '') {
  if (typeof url !== 'string') {
    return false;
  }
  const normalizedPath = url.split('?')[0].replace(/\/+$/, '');
  return REFRESH_EXCLUDED_PATHS.some((path) => normalizedPath.endsWith(path));
}

/**
 * Shared single-flight refresh operation.
 * Uses raw axios directly so it never triggers api's request/response interceptors.
 *
 * @returns {Promise<{ user: Object, accessToken: string }>}
 */
export function refreshAccessToken() {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    try {
      const response = await axios.post(
        `${API_BASE_URL}/auth/refresh`,
        {},
        {
          withCredentials: true,
          timeout: DEFAULT_TIMEOUT_MS,
          headers: {
            'Content-Type': 'application/json',
          },
        }
      );

      const payload = response.data?.data;
      if (!payload?.accessToken) {
        throw new Error('Refresh response did not include an access token');
      }

      setAccessToken(payload.accessToken);
      return payload;
    } catch (error) {
      clearAccessToken();
      notifyAuthFailure();
      throw error;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: DEFAULT_TIMEOUT_MS,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor: inject in-memory Bearer token when not explicitly provided
api.interceptors.request.use(
  (config) => {
    const token = getAccessToken();
    if (token) {
      config.headers = config.headers || {};
      const hasAuthHeader =
        typeof config.headers.get === 'function'
          ? Boolean(config.headers.get('Authorization'))
          : Boolean(config.headers.Authorization || config.headers.authorization);

      if (!hasAuthHeader) {
        if (typeof config.headers.set === 'function') {
          config.headers.set('Authorization', `Bearer ${token}`);
        } else {
          config.headers.Authorization = `Bearer ${token}`;
        }
      }
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor: handle 401 with single-flight refresh & safe single retry
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const status = error.response?.status;

    if (
      !originalRequest ||
      status !== 401 ||
      originalRequest._retry ||
      isRefreshExcludedUrl(originalRequest.url)
    ) {
      return Promise.reject(error);
    }

    originalRequest._retry = true;

    try {
      const { accessToken } = await refreshAccessToken();
      originalRequest.headers = originalRequest.headers || {};
      if (typeof originalRequest.headers.set === 'function') {
        originalRequest.headers.set('Authorization', `Bearer ${accessToken}`);
      } else {
        originalRequest.headers.Authorization = `Bearer ${accessToken}`;
      }
      return api(originalRequest);
    } catch (refreshError) {
      return Promise.reject(refreshError);
    }
  }
);

export default api;
