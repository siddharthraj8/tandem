import { APP_NAME, type HealthResponse } from '@tandem/shared';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { serviceUnavailable } from '../lib/errors.js';

export type DatabaseHealthCheck = () => Promise<void>;

export function createHealthRouter(checkDatabase: DatabaseHealthCheck): Router {
  const router = Router();

  router.get('/health', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      await checkDatabase();
      const body: HealthResponse = {
        status: 'ok',
        service: APP_NAME,
        database: 'ok'
      };
      res.status(200).json(body);
    } catch {
      next(serviceUnavailable('Database unavailable'));
    }
  });

  return router;
}
