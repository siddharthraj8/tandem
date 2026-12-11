import type { ApiErrorBody } from '@tandem/shared';
import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError, notFound } from '../lib/errors.js';
import type { Logger } from '../lib/logger.js';

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(notFound('Route not found'));
}

function isMalformedJsonError(err: unknown): boolean {
  return err instanceof SyntaxError && 'status' in err && err.status === 400;
}

export function createErrorHandler(logger: Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const requestId = req.requestId ?? 'unknown';

    if (err instanceof AppError) {
      const body: ApiErrorBody = {
        error: {
          code: err.code,
          message: err.message,
          requestId
        }
      };
      res.status(err.statusCode).json(body);
      return;
    }

    if (err instanceof ZodError) {
      const message = err.issues
        .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
        .join('; ');
      const body: ApiErrorBody = {
        error: {
          code: 'VALIDATION_ERROR',
          message: message || 'Validation failed',
          requestId
        }
      };
      res.status(400).json(body);
      return;
    }

    if (isMalformedJsonError(err)) {
      const body: ApiErrorBody = {
        error: {
          code: 'INVALID_JSON',
          message: 'Malformed JSON body',
          requestId
        }
      };
      res.status(400).json(body);
      return;
    }

    const pathWithoutQuery = req.originalUrl.split('?')[0] ?? req.path;
    logger.error('unhandled_error', {
      requestId,
      method: req.method,
      path: pathWithoutQuery,
      error: err
    });

    const body: ApiErrorBody = {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
        requestId
      }
    };
    res.status(500).json(body);
  };
}
