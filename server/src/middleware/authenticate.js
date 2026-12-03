import { Prisma, UserStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { verifyAccessToken } from '../utils/tokens.js';

const UNAUTHORIZED_MESSAGE = 'Authentication required';

function createUnauthorizedError() {
  return new AppError(UNAUTHORIZED_MESSAGE, 401, {
    code: 'UNAUTHORIZED',
  });
}

function extractBearerToken(req) {
  const authHeader = req.get('authorization');
  if (typeof authHeader !== 'string') {
    return null;
  }

  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
    return null;
  }

  return parts[1];
}

export const authenticate = asyncHandler(async (req, _res, next) => {
  const token = extractBearerToken(req);
  if (!token) {
    throw createUnauthorizedError();
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw createUnauthorizedError();
  }

  if (
    typeof payload !== 'object' ||
    payload === null ||
    Array.isArray(payload) ||
    typeof payload.sub !== 'string' ||
    payload.sub.trim().length === 0
  ) {
    throw createUnauthorizedError();
  }

  let user;
  try {
    user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        fullName: true,
        avatarUrl: true,
        status: true,
        deletedAt: true,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2023') {
      throw createUnauthorizedError();
    }
    throw error;
  }

  if (!user || user.deletedAt !== null || user.status !== UserStatus.ACTIVE) {
    throw createUnauthorizedError();
  }

  req.user = {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    avatarUrl: user.avatarUrl,
    status: user.status,
  };

  next();
});

export default authenticate;
