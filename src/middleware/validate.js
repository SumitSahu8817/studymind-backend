import { AppError } from './errorHandler.js';

/**
 * Express middleware that validates req.body (or specified target) against a Zod schema.
 */
export function validate(schema, target = 'body') {
  return (req, _res, next) => {
    const result = schema.safeParse(req[target]);
    if (!result.success) {
      const firstIssue = result.error.issues[0];
      const field = firstIssue?.path?.join('.');
      const message = field ? `${field}: ${firstIssue.message}` : firstIssue?.message || 'Validation failed';
      return next(new AppError(message, 400, 'VALIDATION_ERROR'));
    }
    req[target] = result.data;
    return next();
  };
}
