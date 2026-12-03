import crypto from 'node:crypto';
import { Prisma, UserStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/AppError.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import {
  signAccessToken,
  generateRefreshToken,
  hashRefreshToken,
  getRefreshTokenExpiresAt,
} from '../utils/tokens.js';

const INVALID_CREDENTIALS_MESSAGE = 'Invalid email or password';
const INVALID_REFRESH_TOKEN_MESSAGE = 'Invalid or expired refresh token';

/**
 * Map a Prisma User record to a safe public DTO without sensitive fields.
 *
 * @param {import('@prisma/client').User} user
 * @returns {Object}
 */
function toUserDto(user) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    avatarUrl: user.avatarUrl,
    status: user.status,
    emailVerifiedAt: user.emailVerifiedAt,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
  };
}

/**
 * Register a new user account and issue initial access + refresh tokens atomically.
 *
 * @param {Object} params
 * @param {string} params.fullName
 * @param {string} params.email
 * @param {string} params.password
 * @param {string|null} [params.userAgent]
 * @param {string|null} [params.ipAddress]
 * @returns {Promise<{ user: Object, accessToken: string, refreshToken: string }>}
 */
export async function registerUser({
  fullName,
  email,
  password,
  userAgent = null,
  ipAddress = null,
}) {
  const normalizedEmail = email.trim().toLowerCase();
  const passwordHash = await hashPassword(password);
  const rawRefreshToken = generateRefreshToken();
  const refreshTokenHash = hashRefreshToken(rawRefreshToken);
  const tokenFamily = crypto.randomUUID();
  const expiresAt = getRefreshTokenExpiresAt();

  try {
    const user = await prisma.$transaction(async (tx) => {
      const existing = await tx.user.findFirst({
        where: {
          email: {
            equals: normalizedEmail,
            mode: 'insensitive',
          },
        },
        select: { id: true },
      });

      if (existing) {
        throw new AppError('An account with this email already exists', 409, {
          code: 'EMAIL_ALREADY_EXISTS',
        });
      }

      const createdUser = await tx.user.create({
        data: {
          fullName: fullName.trim(),
          email: normalizedEmail,
          passwordHash,
          status: UserStatus.ACTIVE,
        },
      });

      await tx.refreshToken.create({
        data: {
          userId: createdUser.id,
          tokenHash: refreshTokenHash,
          tokenFamily,
          expiresAt,
          userAgent,
          ipAddress,
        },
      });

      return createdUser;
    });

    return {
      user: toUserDto(user),
      accessToken: signAccessToken(user.id),
      refreshToken: rawRefreshToken,
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new AppError('An account with this email already exists', 409, {
        code: 'EMAIL_ALREADY_EXISTS',
      });
    }
    throw error;
  }
}

/**
 * Authenticate an existing active user and issue fresh access + refresh tokens atomically.
 *
 * @param {Object} params
 * @param {string} params.email
 * @param {string} params.password
 * @param {string|null} [params.userAgent]
 * @param {string|null} [params.ipAddress]
 * @returns {Promise<{ user: Object, accessToken: string, refreshToken: string }>}
 */
export async function loginUser({ email, password, userAgent = null, ipAddress = null }) {
  const normalizedEmail = email.trim().toLowerCase();

  const user = await prisma.user.findFirst({
    where: {
      email: {
        equals: normalizedEmail,
        mode: 'insensitive',
      },
    },
  });

  if (!user || user.deletedAt !== null || user.status !== UserStatus.ACTIVE) {
    throw new AppError(INVALID_CREDENTIALS_MESSAGE, 401, {
      code: 'INVALID_CREDENTIALS',
    });
  }

  const isPasswordValid = await verifyPassword(user.passwordHash, password);
  if (!isPasswordValid) {
    throw new AppError(INVALID_CREDENTIALS_MESSAGE, 401, {
      code: 'INVALID_CREDENTIALS',
    });
  }

  const rawRefreshToken = generateRefreshToken();
  const refreshTokenHash = hashRefreshToken(rawRefreshToken);
  const tokenFamily = crypto.randomUUID();
  const expiresAt = getRefreshTokenExpiresAt();

  const updatedUser = await prisma.$transaction(async (tx) => {
    const savedUser = await tx.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    await tx.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: refreshTokenHash,
        tokenFamily,
        expiresAt,
        userAgent,
        ipAddress,
      },
    });

    return savedUser;
  });

  return {
    user: toUserDto(updatedUser),
    accessToken: signAccessToken(updatedUser.id),
    refreshToken: rawRefreshToken,
  };
}

/**
 * Rotate a valid refresh token atomically and detect reuse of previously rotated tokens.
 *
 * @param {Object} params
 * @param {string} params.rawRefreshToken
 * @param {string|null} [params.userAgent]
 * @param {string|null} [params.ipAddress]
 * @returns {Promise<{ user: Object, accessToken: string, refreshToken: string }>}
 */
export async function refreshUserSession({
  rawRefreshToken,
  userAgent = null,
  ipAddress = null,
}) {
  if (typeof rawRefreshToken !== 'string' || rawRefreshToken.trim().length === 0) {
    throw new AppError(INVALID_REFRESH_TOKEN_MESSAGE, 401, {
      code: 'INVALID_REFRESH_TOKEN',
    });
  }

  const tokenHash = hashRefreshToken(rawRefreshToken);
  const newRawRefreshToken = generateRefreshToken();
  const newTokenHash = hashRefreshToken(newRawRefreshToken);
  const newExpiresAt = getRefreshTokenExpiresAt();

  const result = await prisma.$transaction(async (tx) => {
    const now = new Date();

    const existingToken = await tx.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (
      !existingToken ||
      !existingToken.user ||
      existingToken.user.deletedAt !== null ||
      existingToken.user.status !== UserStatus.ACTIVE
    ) {
      return { ok: false };
    }

    if (existingToken.revokedAt !== null) {
      if (existingToken.replacedByTokenId !== null) {
        await tx.refreshToken.updateMany({
          where: {
            tokenFamily: existingToken.tokenFamily,
            revokedAt: null,
          },
          data: { revokedAt: now },
        });
      }
      return { ok: false };
    }

    if (existingToken.expiresAt <= now) {
      return { ok: false };
    }

    const claimResult = await tx.refreshToken.updateMany({
      where: {
        id: existingToken.id,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      data: {
        revokedAt: now,
      },
    });

    if (claimResult.count !== 1) {
      const latestToken = await tx.refreshToken.findUnique({
        where: { id: existingToken.id },
        select: {
          revokedAt: true,
          replacedByTokenId: true,
          tokenFamily: true,
        },
      });

      if (
        latestToken &&
        latestToken.revokedAt !== null &&
        latestToken.replacedByTokenId !== null
      ) {
        await tx.refreshToken.updateMany({
          where: {
            tokenFamily: latestToken.tokenFamily,
            revokedAt: null,
          },
          data: { revokedAt: now },
        });
      }

      return { ok: false };
    }

    const replacementToken = await tx.refreshToken.create({
      data: {
        userId: existingToken.userId,
        tokenHash: newTokenHash,
        tokenFamily: existingToken.tokenFamily,
        expiresAt: newExpiresAt,
        userAgent,
        ipAddress,
      },
    });

    await tx.refreshToken.update({
      where: { id: existingToken.id },
      data: { replacedByTokenId: replacementToken.id },
    });

    return { ok: true, user: existingToken.user };
  });

  if (!result.ok) {
    throw new AppError(INVALID_REFRESH_TOKEN_MESSAGE, 401, {
      code: 'INVALID_REFRESH_TOKEN',
    });
  }

  return {
    user: toUserDto(result.user),
    accessToken: signAccessToken(result.user.id),
    refreshToken: newRawRefreshToken,
  };
}

/**
 * Revoke a single refresh token session idempotently without revoking its token family.
 *
 * @param {string|null|undefined} rawRefreshToken
 * @returns {Promise<void>}
 */
export async function logoutUser(rawRefreshToken) {
  if (typeof rawRefreshToken !== 'string' || rawRefreshToken.trim().length === 0) {
    return;
  }

  const tokenHash = hashRefreshToken(rawRefreshToken);

  await prisma.refreshToken.updateMany({
    where: {
      tokenHash,
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });
}

/**
 * Revoke all active refresh token sessions across all token families for an authenticated user.
 *
 * @param {string} userId
 * @returns {Promise<void>}
 */
export async function logoutAllUserSessions(userId) {
  if (typeof userId !== 'string' || userId.trim().length === 0) {
    throw new AppError('Authentication required', 401, {
      code: 'UNAUTHORIZED',
    });
  }

  await prisma.refreshToken.updateMany({
    where: {
      userId,
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });
}

/**
 * Fetch the sanitized profile of the currently authenticated active user.
 *
 * @param {string} userId
 * @returns {Promise<Object>}
 */
export async function getAuthenticatedUser(userId) {
  if (typeof userId !== 'string' || userId.trim().length === 0) {
    throw new AppError('Authentication required', 401, {
      code: 'UNAUTHORIZED',
    });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      fullName: true,
      avatarUrl: true,
      status: true,
      emailVerifiedAt: true,
      lastLoginAt: true,
      createdAt: true,
      updatedAt: true,
      deletedAt: true,
    },
  });

  if (!user || user.deletedAt !== null || user.status !== UserStatus.ACTIVE) {
    throw new AppError('Authentication required', 401, {
      code: 'UNAUTHORIZED',
    });
  }

  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    avatarUrl: user.avatarUrl,
    status: user.status,
    emailVerifiedAt: user.emailVerifiedAt,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
