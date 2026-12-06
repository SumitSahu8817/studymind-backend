import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

/**
 * Custom operational error class for clean HTTP status responses.
 */
export class AppError extends Error {
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = true;
  }
}

/**
 * Handles unmatched routes cleanly.
 */
export function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    error: {
      code: 'NOT_FOUND',
      message: `Route not found: ${req.method} ${req.originalUrl}`,
    },
  });
}

/**
 * Central Express error handler. Never leaks stack traces in production.
 */
export function errorHandler(err, req, res, _next) {
  let statusCode = err.statusCode || err.status || 500;
  let code = err.code || (statusCode >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR');
  let message = err.message || 'An unexpected error occurred.';

  if (err.name === 'CastError') {
    statusCode = 400;
    code = 'INVALID_ID';
    message = 'Invalid identifier format.';
  } else if (err.code === 11000) {
    statusCode = 409;
    code = 'DUPLICATE_VALUE';
    message = 'A record with this value already exists.';
  } else if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    statusCode = 400;
    code = 'INVALID_JSON';
    message = 'Malformed JSON request body.';
  } else if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    statusCode = 401;
    code = 'INVALID_TOKEN';
    message = 'Invalid or expired session. Please log in again.';
  }

  if (statusCode >= 500) {
    logger.error('Unhandled server error', {
      method: req.method,
      path: req.originalUrl,
      statusCode,
      message,
    });
  }

  const response = {
    success: false,
    error: {
      code,
      message:
        env.isProduction && statusCode >= 500
          ? 'An unexpected error occurred. Please try again later.'
          : message,
    },
  };

  if (!env.isProduction && err.stack) {
    response.error.stack = err.stack;
  }

  res.status(statusCode).json(response);
}
