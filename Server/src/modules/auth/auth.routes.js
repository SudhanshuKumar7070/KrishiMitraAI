import express from 'express';
import { z } from 'zod';
import validate from '../../middlewares/validate.middleware.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import * as authController from './auth.controller.js';

const router = express.Router();

const registerSchema = {
  body: z.object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
    phone: z.string().trim().min(10, 'Phone number is required').max(20),
    password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  }),
};

const loginSchema = {
  body: z.object({
    phone: z.string().trim().min(10, 'Phone number is required').max(20),
    password: z.string().min(1, 'Password is required').max(128),
  }),
};

const refreshSchema = {
  body: z.object({
    refreshToken: z.string().min(1, 'Refresh token is required'),
  }),
};

router.post('/register', validate(registerSchema), authController.register);
router.post('/login', validate(loginSchema), authController.login);
router.post('/refresh', validate(refreshSchema), authController.refresh);
router.post('/logout', authenticate, authController.logout);
router.get('/me', authenticate, authController.me);

export default router;
