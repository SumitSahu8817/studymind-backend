import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { uploadPdfMiddleware } from '../middleware/upload.js';
import { chatRateLimiter } from '../middleware/rateLimit.js';
import { checkQuotaAvailable } from '../middleware/quota.js';
import * as notebookController from '../controllers/notebookController.js';
import * as sourceController from '../controllers/sourceController.js';
import * as chatController from '../controllers/chatController.js';
import * as studyController from '../controllers/studyController.js';
import * as shareController from '../controllers/shareController.js';
import { env } from '../config/env.js';

const router = Router();

router.use(requireAuth);

const createNotebookSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(120),
  description: z.string().trim().max(500).optional().default(''),
});

const updateNotebookSchema = z
  .object({
    title: z.string().trim().min(1, 'Title cannot be empty').max(120).optional(),
    description: z.string().trim().max(500).optional(),
  })
  .refine((data) => data.title !== undefined || data.description !== undefined, {
    message: 'Provide at least title or description to update',
  });

const shareToggleSchema = z.object({
  isPublic: z.boolean(),
});

const createTextSourceSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(200),
  text: z
    .string()
    .trim()
    .min(10, 'Text must be at least 10 characters')
    .max(env.MAX_TEXT_CHARS, `Text cannot exceed ${env.MAX_TEXT_CHARS} characters`),
  type: z.enum(['text', 'image']).optional().default('text'),
  originalFileName: z.string().trim().max(200).optional().default(''),
});

const chatQuestionSchema = z.object({
  question: z.string().trim().min(1, 'Question cannot be empty').max(2000),
});

const cheatSheetSchema = z.object({
  sourceId: z.string().trim().nullable().optional().default(null),
  regenerate: z.boolean().optional().default(false),
});

const flashcardsSchema = z.object({
  sourceId: z.string().trim().nullable().optional().default(null),
  count: z.number().int().min(4).max(20).optional().default(10),
});

const generateQuizSchema = z.object({
  mode: z.enum(['general', 'weak_topics']).optional().default('general'),
  topic: z.string().trim().max(120).optional().default(''),
  count: z.number().int().min(3).max(10).optional().default(5),
});

const submitQuizSchema = z.object({
  mode: z.enum(['general', 'weak_topics']).optional().default('general'),
  questions: z
    .array(
      z.object({
        question: z.string().min(1),
        options: z.array(z.string().min(1)).length(4),
        correctIndex: z.number().int().min(0).max(3),
        topic: z.string().min(1),
        citation: z.string().min(1),
        chunkId: z.string().trim().optional().default(''),
        explanation: z.string().min(1),
        wrongOptionReasons: z.array(z.string()).optional().default([]),
      })
    )
    .min(1),
  answers: z.array(z.number().int().min(0).max(3)).min(1),
});

// Notebooks CRUD & Sample Workspace
router.get('/', notebookController.listNotebooks);
router.post('/sample', notebookController.loadSampleNotebook);
router.post('/', validate(createNotebookSchema), notebookController.createNotebook);
router.get('/:id', notebookController.getNotebook);
router.patch('/:id', validate(updateNotebookSchema), notebookController.updateNotebook);
router.patch('/:id/share', validate(shareToggleSchema), shareController.toggleShare);
router.delete('/:id', notebookController.deleteNotebook);

// Sources ingestion & management
router.get('/:id/sources', sourceController.listSources);
router.get('/:id/sources/:sourceId', sourceController.getSource);
router.post(
  '/:id/sources/pdf',
  checkQuotaAvailable('upload'),
  uploadPdfMiddleware,
  sourceController.uploadPdfSource
);
router.post(
  '/:id/sources/text',
  checkQuotaAvailable('upload'),
  validate(createTextSourceSchema),
  sourceController.createTextSource
);
router.delete('/:id/sources/:sourceId', sourceController.deleteSource);

// Source Inspector chunks (owner-only)
router.get('/:id/chunks/resolve', sourceController.resolveChunk);
router.get('/:id/chunks/:chunkId', sourceController.getChunkDetail);

// Doubt Solver (Agentic RAG Chat)
router.get('/:id/chat', chatController.getChatHistory);
router.delete('/:id/chat', chatController.clearChatHistory);
router.post(
  '/:id/chat',
  chatRateLimiter,
  checkQuotaAvailable('chat'),
  validate(chatQuestionSchema),
  chatController.streamChat
);

// Cheat Sheet, Flashcards, Quiz & Weak Areas
router.get('/:id/cheatsheet', studyController.getCheatSheet);
router.post(
  '/:id/cheatsheet',
  validate(cheatSheetSchema),
  studyController.generateCheatSheet
);

router.get('/:id/flashcards', studyController.listFlashcards);
router.post(
  '/:id/flashcards',
  checkQuotaAvailable('generation'),
  validate(flashcardsSchema),
  studyController.generateFlashcards
);

router.post(
  '/:id/quiz/generate',
  checkQuotaAvailable('generation'),
  validate(generateQuizSchema),
  studyController.generateQuiz
);
router.post('/:id/quiz/submit', validate(submitQuizSchema), studyController.submitQuiz);
router.get('/:id/quiz/history', studyController.getQuizHistory);
router.get('/:id/quiz/history/:attemptId', studyController.getQuizAttempt);

router.get('/:id/weak-areas', studyController.getWeakAreas);

export default router;
