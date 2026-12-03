import api, { refreshAccessToken } from './api.js';
import { setAccessToken, clearAccessToken } from './tokenStore.js';

/**
 * Register a new user account and store the returned access token in memory.
 *
 * @param {{ fullName: string, email: string, password: string }} payload
 * @returns {Promise<{ user: Object, accessToken: string }>}
 */
export async function register({ fullName, email, password }) {
  const response = await api.post('/auth/register', {
    fullName,
    email,
    password,
  });

  const data = response.data?.data;
  if (data?.accessToken) {
    setAccessToken(data.accessToken);
  }

  return data;
}

/**
 * Authenticate an existing user and store the returned access token in memory.
 *
 * @param {{ email: string, password: string }} payload
 * @returns {Promise<{ user: Object, accessToken: string }>}
 */
export async function login({ email, password }) {
  const response = await api.post('/auth/login', {
    email,
    password,
  });

  const data = response.data?.data;
  if (data?.accessToken) {
    setAccessToken(data.accessToken);
  }

  return data;
}

/**
 * Refresh the current session using the HttpOnly refresh-token cookie.
 * Uses the shared single-flight refresh lock.
 *
 * @returns {Promise<{ user: Object, accessToken: string }>}
 */
export async function refresh() {
  return refreshAccessToken();
}

/**
 * Revoke the current refresh-token session and clear the in-memory access token.
 * Relies on the HttpOnly cookie so it succeeds even if the access token has expired.
 *
 * @returns {Promise<Object>}
 */
export async function logout() {
  try {
    const response = await api.post('/auth/logout');
    return response.data;
  } finally {
    clearAccessToken();
  }
}

/**
 * Revoke all active sessions for the authenticated user and clear the in-memory access token.
 *
 * @returns {Promise<Object>}
 */
export async function logoutAll() {
  try {
    const response = await api.post('/auth/logout-all');
    return response.data;
  } finally {
    clearAccessToken();
  }
}

/**
 * Fetch the currently authenticated user's sanitized profile.
 *
 * @returns {Promise<{ user: Object }>}
 */
export async function getMe() {
  const response = await api.get('/auth/me');
  return response.data?.data;
}

const authService = {
  register,
  login,
  refresh,
  logout,
  logoutAll,
  getMe,
};

export default authService;
