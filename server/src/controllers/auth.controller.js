import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { registerSchema, loginSchema } from '../validators/auth.validator.js';
import {
  registerUser,
  loginUser,
  refreshUserSession,
  logoutUser,
  logoutAllUserSessions,
  getAuthenticatedUser,
} from '../services/auth.service.js';
import {
  REFRESH_TOKEN_COOKIE_NAME,
  setRefreshTokenCookie,
  clearRefreshTokenCookie,
} from '../utils/tokens.js';

function extractRequestMetadata(req) {
  const userAgent = req.get('user-agent')?.slice(0, 512) || null;
  const ipAddress = req.ip || null;
  return { userAgent, ipAddress };
}

export const register = asyncHandler(async (req, res) => {
  const input = registerSchema.parse(req.body);
  const { userAgent, ipAddress } = extractRequestMetadata(req);

  const { user, accessToken, refreshToken } = await registerUser({
    ...input,
    userAgent,
    ipAddress,
  });

  setRefreshTokenCookie(res, refreshToken);

  res.status(201).json({
    status: 'success',
    data: {
      user,
      accessToken,
    },
  });
});

export const login = asyncHandler(async (req, res) => {
  const input = loginSchema.parse(req.body);
  const { userAgent, ipAddress } = extractRequestMetadata(req);

  const { user, accessToken, refreshToken } = await loginUser({
    ...input,
    userAgent,
    ipAddress,
  });

  setRefreshTokenCookie(res, refreshToken);

  res.status(200).json({
    status: 'success',
    data: {
      user,
      accessToken,
    },
  });
});

export const refresh = asyncHandler(async (req, res) => {
  const rawRefreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE_NAME];

  if (typeof rawRefreshToken !== 'string' || rawRefreshToken.trim().length === 0) {
    clearRefreshTokenCookie(res);
    throw new AppError('Invalid or expired refresh token', 401, {
      code: 'INVALID_REFRESH_TOKEN',
    });
  }

  const { userAgent, ipAddress } = extractRequestMetadata(req);

  try {
    const { user, accessToken, refreshToken } = await refreshUserSession({
      rawRefreshToken,
      userAgent,
      ipAddress,
    });

    setRefreshTokenCookie(res, refreshToken);

    res.status(200).json({
      status: 'success',
      data: {
        user,
        accessToken,
      },
    });
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 401) {
      clearRefreshTokenCookie(res);
    }
    throw error;
  }
});

export const logout = asyncHandler(async (req, res) => {
  const rawRefreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE_NAME];

  await logoutUser(rawRefreshToken);
  clearRefreshTokenCookie(res);

  res.status(200).json({
    status: 'success',
    message: 'Logged out successfully',
  });
});

export const logoutAll = asyncHandler(async (req, res) => {
  await logoutAllUserSessions(req.user.id);
  clearRefreshTokenCookie(res);

  res.status(200).json({
    status: 'success',
    message: 'Logged out from all sessions successfully',
  });
});

export const getMe = asyncHandler(async (req, res) => {
  const user = await getAuthenticatedUser(req.user.id);

  res.status(200).json({
    status: 'success',
    data: {
      user,
    },
  });
});
