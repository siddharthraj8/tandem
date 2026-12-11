import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { serviceUnavailable } from '../lib/errors.js';
import { getAuthUser } from '../middleware/requireAuth.js';
import { createInviteService } from '../services/invites/inviteService.js';

export interface CreateInvitesRouterOptions {
  sql?: DbClient;
  requireAuth: RequestHandler;
  inviteNow?: () => number;
}

const rawInviteTokenSchema = z.string().trim().min(1).max(256);

export function createInvitesRouter(options: CreateInvitesRouterOptions): Router {
  const router = Router();
  router.use(options.requireAuth);

  function getSql(): DbClient {
    if (!options.sql) {
      throw serviceUnavailable('Database unavailable');
    }
    return options.sql;
  }

  router.post('/:token/accept', async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const token = rawInviteTokenSchema.parse(req.params.token);
    const accepted = await createInviteService(getSql(), { now: options.inviteNow }).acceptInvite(
      token,
      user.id
    );
    res.status(200).json(accepted);
  });

  return router;
}
