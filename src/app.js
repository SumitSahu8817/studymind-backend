import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { env } from './config/env.js';
import { waitForDb } from './config/db.js';
import healthRouter from './routes/health.js';
import authRouter from './routes/auth.js';
import notebooksRouter from './routes/notebooks.js';
import ocrRouter from './routes/ocr.js';
import shareRouter from './routes/share.js';
import demoRouter from './routes/demo.js';
import adminRouter from './routes/admin.js';
import { globalRateLimiter } from './middleware/rateLimit.js';
import { AppError, errorHandler, notFoundHandler } from './middleware/errorHandler.js';

const app = express();

// Trust first proxy (required on Render for accurate IP rate limiting later)
app.set('trust proxy', 1);

const allowedOrigins = env.CLIENT_URL.split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);

app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes(origin)) return callback(null, true);
      if (!env.isProduction && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Global API rate limit (100 req / 15 min per IP; skips /api/health)
app.use('/api', globalRateLimiter);

// Root info route (useful for Render root probes)
app.get('/', (_req, res) => {
  res.status(200).json({
    success: true,
    service: 'StudyMind API',
    health: '/api/health',
  });
});

// Routes
app.use('/api/health', healthRouter);

// Ensure DB connection is ready for database-backed routes (skip in unit tests without live DB)
app.use('/api', async (_req, _res, next) => {
  if (env.NODE_ENV === 'test') return next();
  const ready = await waitForDb(5000);
  if (!ready) {
    return next(
      new AppError(
        'Database is connecting. Please try again in a few seconds.',
        503,
        'DB_CONNECTING'
      )
    );
  }
  return next();
});

app.use('/api/auth', authRouter);
app.use('/api/notebooks', notebooksRouter);
app.use('/api/ocr', ocrRouter);
app.use('/api/share', shareRouter);
app.use('/api/demo', demoRouter);
app.use('/api/admin', adminRouter);

// 404 & Central Error Handling
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
