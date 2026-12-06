import app from './app.js';
import { env } from './config/env.js';
import { connectDBWithRetry, disconnectDB } from './config/db.js';
import { logger } from './utils/logger.js';

let server;

async function startServer() {
  // Start HTTP listener immediately so /api/health responds right away during cold starts
  server = app.listen(env.PORT, () => {
    logger.info(`StudyMind API running on port ${env.PORT} (${env.NODE_ENV})`);
  });

  // Keep-alive timeouts tuned above standard reverse-proxy timeouts (Render/Cloudflare)
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  // Connect to MongoDB in background with retry so transient Atlas blips never kill port 5000
  connectDBWithRetry();
}

async function shutdown(signal) {
  logger.info(`Received ${signal}. Shutting down gracefully...`);
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDB();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Promise Rejection', {
    error: reason instanceof Error ? reason.message : String(reason),
  });
});

startServer();
