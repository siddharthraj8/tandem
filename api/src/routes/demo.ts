import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { DbClient } from '../db/client.js';
import { serviceUnavailable } from '../lib/errors.js';
import { getAuthUser } from '../middleware/requireAuth.js';
import { createDemoService } from '../services/demo/demoService.js';

export interface CreateDemoRouterOptions {
  sql?: DbClient;
  requireAuth: RequestHandler;
}

export function createDemoRouter(options: CreateDemoRouterOptions): Router {
  const router = Router();
  router.use(options.requireAuth);

  function getSql(): DbClient {
    if (!options.sql) {
      throw serviceUnavailable('Database unavailable');
    }
    return options.sql;
  }

  router.post('/', async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const board = await createDemoService(getSql()).createDemoBoard(user.id);
    res.status(201).json({ board });
  });

  return router;
}
