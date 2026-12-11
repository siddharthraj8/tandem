import { createServer } from 'node:http';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createDbClient } from './db/client.js';
import { createLogger } from './lib/logger.js';
import { createWsTicketStore } from './services/auth/wsTickets.js';

const env = loadEnv();
const logger = createLogger({ level: env.LOG_LEVEL });
const sql = createDbClient(env.DATABASE_URL);
const wsTicketStore = createWsTicketStore();

const app = createApp({
  sql,
  logger,
  corsOrigin: env.CORS_ORIGIN,
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  wsTicketStore
});

const server = createServer(app);

server.listen(env.PORT, () => {
  logger.info('api_listening', {
    port: env.PORT,
    nodeEnv: env.NODE_ENV
  });
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info('api_shutting_down', { signal });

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
