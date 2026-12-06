import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as shareController from '../controllers/shareController.js';

const router = Router();

router.get('/:shareToken', shareController.getSharedNotebook);
router.post('/:shareToken/copy', requireAuth, shareController.copySharedNotebook);

export default router;
