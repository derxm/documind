import rateLimit from 'express-rate-limit';

function createAuthRateLimiter({ max, message }) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        status: 'error',
        code: 'RATE_LIMIT_EXCEEDED',
        message,
      });
    },
  });
}

export const registerRateLimiter = createAuthRateLimiter({
  max: 5,
  message: 'Too many registration attempts. Please try again in 15 minutes.',
});

export const loginRateLimiter = createAuthRateLimiter({
  max: 10,
  message: 'Too many login attempts. Please try again in 15 minutes.',
});

export const refreshRateLimiter = createAuthRateLimiter({
  max: 30,
  message: 'Too many token refresh attempts. Please try again in 15 minutes.',
});
