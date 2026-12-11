import type { NextFunction, Request, Response } from 'express';
import type { Logger } from '../lib/logger.js';

export function createRequestLoggerMiddleware(logger: Logger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const startedAt = process.hrtime.bigint();

    res.on('finish', () => {
      const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      const pathWithoutQuery = req.originalUrl.split('?')[0] ?? req.path;
      logger.info('http_request', {
        requestId: req.requestId,
        method: req.method,
        path: pathWithoutQuery,
        statusCode: res.statusCode,
        durationMs: Math.round(elapsedMs * 100) / 100
      });
    });

    next();
  };
}
