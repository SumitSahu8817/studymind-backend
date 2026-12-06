import { assertQuotaAvailable, consumeQuota } from '../services/quotaService.js';

/**
 * Middleware that checks and consumes 1 daily quota unit immediately before the handler runs.
 */
export function enforceQuota(type) {
  return async (req, _res, next) => {
    try {
      await consumeQuota(req.user.id, type);
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/**
 * Middleware that verifies quota is available without consuming yet
 * (for endpoints that may return a cached response without calling the LLM).
 */
export function checkQuotaAvailable(type) {
  return async (req, _res, next) => {
    try {
      await assertQuotaAvailable(req.user.id, type);
      return next();
    } catch (err) {
      return next(err);
    }
  };
}
