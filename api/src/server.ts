import { createServer } from 'node:http';
import type { BoardRole } from '@tandem/shared';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createDbClient } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { createLogger } from './lib/logger.js';
import { createWsTicketStore } from './services/auth/wsTickets.js';
import { DemoBotManager } from './services/demo/demoBot.js';
import { createWsGateway, type WsGateway } from './ws/gateway.js';

const env = loadEnv();
const logger = createLogger({ level: env.LOG_LEVEL });
const sql = createDbClient(env.DATABASE_URL);
const wsTicketStore = createWsTicketStore();

const gatewayRef: { current: WsGateway | null } = { current: null };
const botRef: { current: DemoBotManager | null } = { current: null };

const app = createApp({
  sql,
  logger,
  corsOrigin: env.CORS_ORIGIN,
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  wsTicketStore,
  onMemberJoined: (boardId, member) => {
    gatewayRef.current?.notifyMemberJoined(boardId, member);
  },
  onMemberRoleChanged: (boardId: string, userId: string, role: BoardRole) => {
    gatewayRef.current?.notifyMemberRoleChanged(boardId, userId, role);
  },
  onMemberRemoved: (boardId: string, userId: string) => {
    gatewayRef.current?.notifyMemberRemoved(boardId, userId);
  }
});

const server = createServer(app);
const wsGateway = createWsGateway({
  server,
  sql,
  wsTicketStore,
  logger,
  onSessionJoin: (session, boardId) => {
    void botRef.current?.handleHumanJoin(session, boardId);
  },
  onSessionLeave: (session, boardId) => {
    botRef.current?.handleHumanLeave(session, boardId);
  }
});
gatewayRef.current = wsGateway;
botRef.current = new DemoBotManager({
  sql,
  rooms: wsGateway.rooms,
  presence: wsGateway.presence,
  logger
});

async function start(): Promise<void> {
  if (process.env.RUN_MIGRATIONS === 'true') {
    const migrationResult = await runMigrations(sql);
    logger.info('migrations_complete', {
      applied: migrationResult.applied,
      skippedCount: migrationResult.skipped.length
    });
  }

  server.listen(env.PORT, () => {
    logger.info('api_listening', {
      port: env.PORT,
      nodeEnv: env.NODE_ENV
    });
  });
}

void start().catch(async (err: unknown) => {
  logger.error('api_start_failed', { error: err });
  await sql.end({ timeout: 5 });
  process.exit(1);
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info('api_shutting_down', { signal });

  botRef.current?.close();
  await wsGateway.close();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  await sql.end({ timeout: 5 });
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
