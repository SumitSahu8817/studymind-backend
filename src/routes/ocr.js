import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { uploadImageMiddleware } from '../middleware/upload.js';
import * as sourceController from '../controllers/sourceController.js';

const router = Router();

/**
 * POST /api/ocr
 * Runs Tesseract OCR on an uploaded image (PNG/JPG/WEBP) and returns extracted text
 * for user review before persisting anything to the database.
 */
router.post('/', requireAuth, uploadImageMiddleware, sourceController.runOcr);

export default router;
