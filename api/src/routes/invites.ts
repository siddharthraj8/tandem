import type { BoardRole } from '@tandem/shared';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { serviceUnavailable } from '../lib/errors.js';
import { getAuthUser } from '../middleware/requireAuth.js';
import { createInviteService } from '../services/invites/inviteService.js';

export interface MemberJoinedEvent {
  userId: string;
  role: BoardRole;
  displayName: string;
  markerIndex: number;
}

export interface CreateInvitesRouterOptions {
  sql?: DbClient;
  requireAuth: RequestHandler;
  inviteNow?: () => number;
  onMemberJoined?: (boardId: string, member: MemberJoinedEvent) => void;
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
    const sql = getSql();
    const accepted = await createInviteService(sql, { now: options.inviteNow }).acceptInvite(
      token,
      user.id
    );
    if (options.onMemberJoined) {
      const rows = await sql<{ display_name: string }[]>`
        SELECT display_name FROM users WHERE id = ${user.id}
      `;
      options.onMemberJoined(accepted.boardId, {
        userId: user.id,
        role: accepted.role,
        displayName: rows[0]?.display_name ?? 'Member',
        markerIndex: accepted.markerIndex
      });
    }
    res.status(200).json(accepted);
  });

  return router;
}
