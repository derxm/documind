let accessToken = null;
let authFailureHandler = null;

/**
 * Retrieve the current in-memory access token.
 *
 * @returns {string | null}
 */
export function getAccessToken() {
  return accessToken;
}

/**
 * Store a validated access token in memory only.
 *
 * @param {string} token
 */
export function setAccessToken(token) {
  if (typeof token !== 'string' || token.trim().length === 0) {
    throw new TypeError('Access token must be a non-empty string');
  }
  accessToken = token;
}

/**
 * Clear the in-memory access token.
 */
export function clearAccessToken() {
  accessToken = null;
}

/**
 * Register a callback invoked when session refresh fails.
 *
 * @param {Function | null} handler
 */
export function setAuthFailureHandler(handler) {
  if (handler !== null && typeof handler !== 'function') {
    throw new TypeError('Auth failure handler must be a function or null');
  }
  authFailureHandler = handler;
}

/**
 * Notify the registered authentication-failure handler, if any.
 */
export function notifyAuthFailure() {
  if (typeof authFailureHandler === 'function') {
    authFailureHandler();
  }
}
