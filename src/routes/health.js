import { Router } from 'express';
import { getDbStatus } from '../config/db.js';

const router = Router();

/**
 * GET /api/health
 * Reports service health, database connection state, and uptime in seconds.
 */
router.get('/', (_req, res) => {
  const db = getDbStatus();
  const isHealthy = db === 'connected';

  res.status(isHealthy ? 200 : 503).json({
    status: isHealthy ? 'ok' : 'degraded',
    db,
    uptime: Math.floor(process.uptime()),
  });
});

export default router;
