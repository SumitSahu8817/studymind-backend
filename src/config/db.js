import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from '../utils/logger.js';

const READY_STATE_LABELS = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

let listenersAttached = false;
let activeConnectPromise = null;

/**
 * Returns the human-readable Mongoose connection status.
 */
export function getDbStatus() {
  return READY_STATE_LABELS[mongoose.connection.readyState] || 'unknown';
}

function attachListeners() {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on('connected', () => {
    logger.info('MongoDB connected');
  });

  mongoose.connection.on('disconnected', () => {
    logger.warn('MongoDB disconnected');
  });

  mongoose.connection.on('error', (err) => {
    logger.error('MongoDB connection error', { error: err.message });
  });
}

/**
 * Connects to MongoDB Atlas via Mongoose with sensible pool & timeout settings.
 */
export async function connectDB() {
  if (mongoose.connection.readyState === 1) return mongoose.connection;
  if (activeConnectPromise) return activeConnectPromise;

  mongoose.set('strictQuery', true);
  attachListeners();

  activeConnectPromise = mongoose
    .connect(env.MONGODB_URI, {
      maxPoolSize: 20,
      serverSelectionTimeoutMS: 15000,
      socketTimeoutMS: 45000,
    })
    .finally(() => {
      activeConnectPromise = null;
    });

  return activeConnectPromise;
}

/**
 * Connects to MongoDB with automatic background retries so the HTTP server
 * stays alive during transient Atlas DNS/network delays.
 */
export async function connectDBWithRetry(retryDelayMs = 4000) {
  while (mongoose.connection.readyState !== 1) {
    try {
      await connectDB();
      return;
    } catch (err) {
      logger.error('MongoDB startup connection failed; retrying...', {
        error: err.message,
        retryInMs: retryDelayMs,
      });
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }
}

/**
 * Waits briefly for an in-progress DB connection before failing requests.
 */
export async function waitForDb(timeoutMs = 5000) {
  if (mongoose.connection.readyState === 1) return true;

  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (mongoose.connection.readyState === 1) return true;
    if (mongoose.connection.readyState === 0 && !activeConnectPromise) {
      connectDB().catch(() => {});
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return mongoose.connection.readyState === 1;
}

/**
 * Gracefully closes the MongoDB connection on server shutdown.
 */
export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
  }
}
