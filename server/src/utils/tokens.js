import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export const ACCESS_TOKEN_ALGORITHM = 'HS256';
export const REFRESH_TOKEN_COOKIE_NAME = 'refreshToken';
export const REFRESH_TOKEN_COOKIE_PATH = '/api/auth';
const REFRESH_TOKEN_BYTES = 48;

/**
 * Sign a short-lived JWT access token with `sub` set to the user ID.
 *
 * @param {string} userId
 * @returns {string}
 */
export function signAccessToken(userId) {
  if (typeof userId !== 'string' || userId.trim().length === 0) {
    throw new TypeError('userId must be a non-empty string');
  }

  return jwt.sign({}, env.JWT_ACCESS_SECRET, {
    subject: userId,
    algorithm: ACCESS_TOKEN_ALGORITHM,
    expiresIn: env.JWT_ACCESS_EXPIRES_IN,
  });
}

/**
 * Verify an access JWT using the configured secret and explicit HS256 algorithm.
 *
 * @param {string} token
 * @returns {import('jsonwebtoken').JwtPayload}
 */
export function verifyAccessToken(token) {
  if (typeof token !== 'string' || token.trim().length === 0) {
    throw new jwt.JsonWebTokenError('Access token must be a non-empty string');
  }

  return jwt.verify(token, env.JWT_ACCESS_SECRET, {
    algorithms: [ACCESS_TOKEN_ALGORITHM],
  });
}

/**
 * Generate a cryptographically random opaque refresh token safe for cookie transport.
 *
 * @returns {string}
 */
export function generateRefreshToken() {
  return crypto.randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
}

/**
 * Compute a deterministic SHA-256 hex digest of a raw refresh token for database storage.
 *
 * @param {string} rawToken
 * @returns {string}
 */
export function hashRefreshToken(rawToken) {
  if (typeof rawToken !== 'string' || rawToken.length === 0) {
    throw new TypeError('Refresh token must be a non-empty string');
  }

  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/**
 * Calculate the expiration timestamp for a newly issued refresh token.
 *
 * @returns {Date}
 */
export function getRefreshTokenExpiresAt() {
  return new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * Build consistent cookie options for the HttpOnly refresh token cookie.
 *
 * @returns {import('express').CookieOptions}
 */
export function getRefreshCookieOptions() {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAMESITE,
    path: REFRESH_TOKEN_COOKIE_PATH,
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  };
}

/**
 * Attach the opaque refresh token as an HttpOnly cookie scoped to /api/auth.
 *
 * @param {import('express').Response} res
 * @param {string} rawToken
 */
export function setRefreshTokenCookie(res, rawToken) {
  res.cookie(REFRESH_TOKEN_COOKIE_NAME, rawToken, getRefreshCookieOptions());
}

/**
 * Clear the refresh token cookie using matching path and security attributes.
 *
 * @param {import('express').Response} res
 */
export function clearRefreshTokenCookie(res) {
  const { maxAge: _maxAge, ...clearOptions } = getRefreshCookieOptions();
  res.clearCookie(REFRESH_TOKEN_COOKIE_NAME, clearOptions);
}
