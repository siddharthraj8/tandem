import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { DbClient } from './db/client.js';
import type { Logger } from './lib/logger.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { createRequestLoggerMiddleware } from './middleware/requestLogger.js';
import { createHealthRouter, type DatabaseHealthCheck } from './routes/health.js';

export interface CreateAppOptions {
  sql?: DbClient;
  checkDatabase?: DatabaseHealthCheck;
  logger: Logger;
  corsOrigin: string;
  registerTestRoutes?: (app: Express) => void;
}

export function createApp(options: CreateAppOptions): Express {
  const app = express();
  app.disable('x-powered-by');

  const checkDatabase: DatabaseHealthCheck =
    options.checkDatabase ??
    (async () => {
      if (!options.sql) {
        throw new Error('Database client is not configured');
      }
      await options.sql`SELECT 1`;
    });

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Access-Control-Allow-Origin', options.corsOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Request-Id');
    res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(requestIdMiddleware);
  app.use(createRequestLoggerMiddleware(options.logger));
  app.use(express.json({ limit: '100kb' }));

  app.use(createHealthRouter(checkDatabase));

  if (options.registerTestRoutes) {
    options.registerTestRoutes(app);
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(options.logger));

  return app;
}
