import {
  activityQuerySchema,
  createBoardInputSchema,
  createInviteInputSchema,
  renameBoardInputSchema,
  updateMemberRoleInputSchema,
  uuidSchema,
  type BoardRole
} from '@tandem/shared';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { DbClient } from '../db/client.js';
import { serviceUnavailable } from '../lib/errors.js';
import { getAuthUser } from '../middleware/requireAuth.js';
import { createActivityService } from '../services/boards/activityService.js';
import { createBoardService } from '../services/boards/boardService.js';
import { createMemberService } from '../services/boards/memberService.js';
import { createStateService } from '../services/boards/stateService.js';
import { createInviteService } from '../services/invites/inviteService.js';

export interface CreateBoardsRouterOptions {
  sql?: DbClient;
  requireAuth: RequestHandler;
  inviteNow?: () => number;
  onMemberRoleChanged?: (boardId: string, userId: string, role: BoardRole) => void;
  onMemberRemoved?: (boardId: string, userId: string) => void;
}

export function createBoardsRouter(options: CreateBoardsRouterOptions): Router {
  const router = Router();
  router.use(options.requireAuth);

  function getSql(): DbClient {
    if (!options.sql) {
      throw serviceUnavailable('Database unavailable');
    }
    return options.sql;
  }

  router.get('/', async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const boards = await createBoardService(getSql()).listBoards(user.id);
    res.status(200).json({ boards });
  });

  router.post('/', async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const input = createBoardInputSchema.parse(req.body);
    const board = await createBoardService(getSql()).createBoard(user.id, input);
    res.status(201).json({ board });
  });

  router.get('/:id', async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const boardId = uuidSchema.parse(req.params.id);
    const snapshot = await createStateService(getSql()).getBoardState(boardId, user.id);
    res.status(200).json(snapshot);
  });

  router.get('/:id/activity', async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const boardId = uuidSchema.parse(req.params.id);
    const query = activityQuerySchema.parse(req.query);
    const activity = await createActivityService(getSql()).getBoardActivity(
      boardId,
      user.id,
      query
    );
    res.status(200).json(activity);
  });

  router.patch('/:id', async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const boardId = uuidSchema.parse(req.params.id);
    const input = renameBoardInputSchema.parse(req.body);
    const board = await createBoardService(getSql()).renameBoard(boardId, user.id, input);
    res.status(200).json({ board });
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const boardId = uuidSchema.parse(req.params.id);
    await createBoardService(getSql()).deleteBoard(boardId, user.id);
    res.status(200).json({ id: boardId, deleted: true });
  });

  router.get('/:id/members', async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const boardId = uuidSchema.parse(req.params.id);
    const members = await createMemberService(getSql()).listMembers(boardId, user.id);
    res.status(200).json({ members });
  });

  router.patch('/:id/members/:userId', async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const boardId = uuidSchema.parse(req.params.id);
    const targetUserId = uuidSchema.parse(req.params.userId);
    const input = updateMemberRoleInputSchema.parse(req.body);
    const member = await createMemberService(getSql()).updateMemberRole(
      boardId,
      user.id,
      targetUserId,
      input
    );
    options.onMemberRoleChanged?.(boardId, targetUserId, member.role);
    res.status(200).json({ member });
  });

  router.delete('/:id/members/:userId', async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const boardId = uuidSchema.parse(req.params.id);
    const targetUserId = uuidSchema.parse(req.params.userId);
    const result = await createMemberService(getSql()).removeMember(
      boardId,
      user.id,
      targetUserId
    );
    options.onMemberRemoved?.(boardId, targetUserId);
    res.status(200).json(result);
  });

  router.post('/:id/invites', async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const boardId = uuidSchema.parse(req.params.id);
    const input = createInviteInputSchema.parse(req.body ?? {});
    const created = await createInviteService(getSql(), { now: options.inviteNow }).createInvite(
      boardId,
      user.id,
      input
    );
    res.status(201).json(created);
  });

  router.delete('/:id/invites/:inviteId', async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const boardId = uuidSchema.parse(req.params.id);
    const inviteId = uuidSchema.parse(req.params.inviteId);
    const revoked = await createInviteService(getSql(), { now: options.inviteNow }).revokeInvite(
      boardId,
      user.id,
      inviteId
    );
    res.status(200).json(revoked);
  });

  return router;
}
