import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { env } from '../config/env.js';

export const notFoundHandler = (_req, res, _next) => {
  res.status(404).json({
    status: 'error',
    code: 'ROUTE_NOT_FOUND',
    message: 'Route not found',
  });
};

export const errorHandler = (err, _req, res, _next) => {
  // Zod request validation errors
  if (err instanceof ZodError) {
    return res.status(400).json({
      status: 'error',
      code: 'VALIDATION_ERROR',
      message: 'Validation failed',
      errors: err.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }

  // Malformed JSON payload
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      status: 'error',
      code: 'INVALID_JSON',
      message: 'Invalid JSON request body',
    });
  }

  // Prisma known errors — never expose internal database schema or SQL details
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      return res.status(409).json({
        status: 'error',
        code: 'CONFLICT',
        message: 'A record with the provided value already exists',
      });
    }
    if (err.code === 'P2025') {
      return res.status(404).json({
        status: 'error',
        code: 'NOT_FOUND',
        message: 'Requested resource was not found',
      });
    }
    if (err.code === 'P2003') {
      return res.status(400).json({
        status: 'error',
        code: 'INVALID_REFERENCE',
        message: 'Referenced resource does not exist or cannot be modified',
      });
    }

    console.error('[Prisma Error]', err.code);
    return res.status(500).json({
      status: 'error',
      code: 'DATABASE_ERROR',
      message: 'Internal server error',
    });
  }

  if (err instanceof Prisma.PrismaClientValidationError) {
    console.error('[Prisma Validation Error]');
    return res.status(400).json({
      status: 'error',
      code: 'INVALID_REQUEST',
      message: 'Invalid database query parameters',
    });
  }

  const isOperational = Boolean(err.isOperational || err.statusCode);
  const statusCode = err.statusCode || 500;
  const code = err.code || (statusCode >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR');
  const message = isOperational ? err.message : 'Internal server error';

  if (statusCode >= 500) {
    console.error('[Error]', err.message);
  }

  return res.status(statusCode).json({
    status: 'error',
    code,
    message,
    ...(err.details ? { details: err.details } : {}),
    ...(env.NODE_ENV === 'development' && { stack: err.stack }),
  });
};
