import type { BoardRole } from '@tandem/shared';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { DbClient } from './db/client.js';
import type { Logger } from './lib/logger.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { createRequestLoggerMiddleware } from './middleware/requestLogger.js';
import { createRequireAuthMiddleware } from './middleware/requireAuth.js';
import { createAuthRouter } from './routes/auth.js';
import { createBoardsRouter } from './routes/boards.js';
import { createDemoRouter } from './routes/demo.js';
import { createHealthRouter, type DatabaseHealthCheck } from './routes/health.js';
import { createInvitesRouter, type MemberJoinedEvent } from './routes/invites.js';
import { createJwtService } from './services/auth/jwt.js';
import { createWsTicketStore, type WsTicketStore } from './services/auth/wsTickets.js';

export interface CreateAppOptions {
  sql?: DbClient;
  checkDatabase?: DatabaseHealthCheck;
  logger: Logger;
  corsOrigin: string;
  jwtSecret: string;
  jwtExpiresIn?: string;
  wsTicketStore?: WsTicketStore;
  inviteNow?: () => number;
  onMemberJoined?: (boardId: string, member: MemberJoinedEvent) => void;
  onMemberRoleChanged?: (boardId: string, userId: string, role: BoardRole) => void;
  onMemberRemoved?: (boardId: string, userId: string) => void;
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

  const jwtService = createJwtService(options.jwtSecret, options.jwtExpiresIn);
  const wsTicketStore = options.wsTicketStore ?? createWsTicketStore();
  const requireAuth = createRequireAuthMiddleware(jwtService);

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
  app.use(
    createAuthRouter({
      sql: options.sql,
      jwtService,
      wsTicketStore,
      requireAuth
    })
  );
  app.use(
    '/boards',
    createBoardsRouter({
      sql: options.sql,
      requireAuth,
      inviteNow: options.inviteNow,
      onMemberRoleChanged: options.onMemberRoleChanged,
      onMemberRemoved: options.onMemberRemoved
    })
  );
  app.use(
    '/invites',
    createInvitesRouter({
      sql: options.sql,
      requireAuth,
      inviteNow: options.inviteNow,
      onMemberJoined: options.onMemberJoined
    })
  );
  app.use(
    '/demo',
    createDemoRouter({
      sql: options.sql,
      requireAuth
    })
  );

  if (options.registerTestRoutes) {
    options.registerTestRoutes(app);
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(options.logger));

  return app;
}
