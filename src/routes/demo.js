import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { demoChatRateLimiter } from '../middleware/rateLimit.js';
import * as shareController from '../controllers/shareController.js';

const router = Router();

const demoChatSchema = z.object({
  question: z.string().trim().min(1, 'Question cannot be empty').max(1000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(2000),
      })
    )
    .max(6)
    .optional()
    .default([]),
});

router.get('/', shareController.getDemoWorkspace);
router.post('/chat', demoChatRateLimiter, validate(demoChatSchema), shareController.streamDemoChat);

export default router;
