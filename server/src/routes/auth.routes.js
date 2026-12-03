import { Router } from 'express';
import {
  register,
  login,
  refresh,
  logout,
  logoutAll,
} from '../controllers/auth.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import {
  registerRateLimiter,
  loginRateLimiter,
  refreshRateLimiter,
} from '../middleware/rateLimiter.js';

const router = Router();

router.post('/register', registerRateLimiter, register);
router.post('/login', loginRateLimiter, login);
router.post('/refresh', refreshRateLimiter, refresh);
router.post('/logout', logout);
router.post('/logout-all', authenticate, logoutAll);

export default router;
