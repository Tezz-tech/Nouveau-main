import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { env } from '../config/env.js';

export function notFoundHandler(req, _res, next) {
  next(new AppError(404, 'not_found', `Route ${req.method} ${req.path} not found`));
}

export function errorHandler(err, req, res, _next) {
  if (err instanceof ZodError) {
    return res.status(422).json({
      error: {
        code: 'validation_error',
        message: 'Invalid input',
        details: err.issues,
        requestId: req.id,
      },
    });
  }
  const known = err instanceof AppError;
  const status = known ? err.status : (err.status ?? err.statusCode ?? 500);
  const isServerError = status >= 500;
  if (isServerError) req.log?.error({ err }, 'Unhandled error');
  res.status(status).json({
    error: {
      code: known ? err.code : isServerError ? 'internal_error' : 'error',
      // Never leak internals for 5xx, and never leak stacks in production.
      message:
        isServerError && env.NODE_ENV === 'production' ? 'Something went wrong' : err.message,
      details: known ? err.details : undefined,
      requestId: req.id,
      ...(env.NODE_ENV !== 'production' && isServerError ? { stack: err.stack } : {}),
    },
  });
}
