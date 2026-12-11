import {
  apiErrorBodySchema,
  authResponseSchema,
  wsTicketResponseSchema
} from '@tandem/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDbClient, type DbClient } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { createLogger } from '../src/lib/logger.js';
import { createJwtService } from '../src/services/auth/jwt.js';
import { createWsTicketStore } from '../src/services/auth/wsTickets.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://tandem:tandem@localhost:5433/tandem_test';
const TEST_JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-chars';

describe('authentication and ws-ticket flows', () => {
  let sql: DbClient;

  beforeAll(async () => {
    sql = createDbClient(TEST_DB_URL);
    await runMigrations(sql);
  });

  beforeEach(async () => {
    await sql`TRUNCATE TABLE ops, cards, columns, invites, board_members, boards, users CASCADE`;
  });

  afterAll(async () => {
    await sql`TRUNCATE TABLE ops, cards, columns, invites, board_members, boards, users CASCADE`;
    await sql.end();
  });

  it('registers, hashes password with argon2id, logs in, and keeps secrets out of logs', async () => {
    const logs: string[] = [];
    const logger = createLogger({
      level: 'debug',
      write: (line) => logs.push(line)
    });
    const wsTicketStore = createWsTicketStore();
    const app = createApp({
      sql,
      logger,
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET,
      wsTicketStore
    });

    const plainPassword = 'correct-horse-battery-99';

    const registerRes = await request(app).post('/auth/register').send({
      email: '  Sid@Tandem.dev ',
      password: plainPassword,
      displayName: 'Sid'
    });

    expect(registerRes.status).toBe(201);
    const registered = authResponseSchema.parse(registerRes.body);
    expect(registered.user.email).toBe('sid@tandem.dev');
    expect(registered.user.displayName).toBe('Sid');

    const dbRows = await sql<{ password_hash: string }[]>`
      SELECT password_hash FROM users WHERE id = ${registered.user.id}
    `;
    expect(dbRows[0]?.password_hash).toMatch(/^\$argon2id\$/);
    expect(dbRows[0]?.password_hash).not.toContain(plainPassword);

    const duplicateRes = await request(app).post('/auth/register').send({
      email: 'sid@tandem.dev',
      password: plainPassword,
      displayName: 'Sid Copy'
    });
    expect(duplicateRes.status).toBe(409);
    expect(apiErrorBodySchema.parse(duplicateRes.body).error.code).toBe('EMAIL_TAKEN');

    const loginRes = await request(app).post('/auth/login').send({
      email: 'SID@tandem.dev',
      password: plainPassword
    });
    expect(loginRes.status).toBe(200);
    const loggedIn = authResponseSchema.parse(loginRes.body);
    expect(loggedIn.user.id).toBe(registered.user.id);

    const badPassRes = await request(app).post('/auth/login').send({
      email: 'sid@tandem.dev',
      password: 'wrong-password'
    });
    expect(badPassRes.status).toBe(401);

    const unknownUserRes = await request(app).post('/auth/login').send({
      email: 'nobody@tandem.dev',
      password: plainPassword
    });
    expect(unknownUserRes.status).toBe(401);
    expect(badPassRes.body.error.message).toBe(unknownUserRes.body.error.message);

    const ticketRes = await request(app)
      .post('/ws-ticket')
      .set('Authorization', `Bearer ${loggedIn.token}`);
    expect(ticketRes.status).toBe(200);
    const ticketBody = wsTicketResponseSchema.parse(ticketRes.body);
    expect(wsTicketStore.consume(ticketBody.ticket)).toEqual({ userId: registered.user.id });
    expect(wsTicketStore.consume(ticketBody.ticket)).toBeNull();

    const joinedLogs = logs.join('\n');
    expect(joinedLogs).not.toContain(plainPassword);
    expect(joinedLogs).not.toContain(dbRows[0]!.password_hash);
    expect(joinedLogs).not.toContain(registered.token);
    expect(joinedLogs).not.toContain(loggedIn.token);
    expect(joinedLogs).not.toContain(ticketBody.ticket);
  });

  it('rejects unauthenticated, malformed, tampered, and expired bearer tokens', async () => {
    const app = createApp({
      sql,
      logger: createLogger({ level: 'silent' }),
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET
    });

    const missingRes = await request(app).post('/ws-ticket');
    expect(missingRes.status).toBe(401);
    expect(apiErrorBodySchema.parse(missingRes.body).error.code).toBe('UNAUTHORIZED');

    const badSchemeRes = await request(app)
      .post('/ws-ticket')
      .set('Authorization', 'Basic abc123');
    expect(badSchemeRes.status).toBe(401);

    const badJwtRes = await request(app)
      .post('/ws-ticket')
      .set('Authorization', 'Bearer not.a.jwt');
    expect(badJwtRes.status).toBe(401);

    const wrongSecretJwt = await createJwtService('another-jwt-secret-that-is-at-least-32').sign({
      id: '11111111-1111-4111-8111-111111111111',
      email: 'sid@tandem.dev',
      displayName: 'Sid'
    });
    const wrongSecretRes = await request(app)
      .post('/ws-ticket')
      .set('Authorization', `Bearer ${wrongSecretJwt}`);
    expect(wrongSecretRes.status).toBe(401);

    const expiredJwt = await createJwtService(TEST_JWT_SECRET, '-1s').sign({
      id: '11111111-1111-4111-8111-111111111111',
      email: 'sid@tandem.dev',
      displayName: 'Sid'
    });
    const expiredRes = await request(app)
      .post('/ws-ticket')
      .set('Authorization', `Bearer ${expiredJwt}`);
    expect(expiredRes.status).toBe(401);
  });

  it('rejects invalid register payloads with 400 validation errors', async () => {
    const app = createApp({
      sql,
      logger: createLogger({ level: 'silent' }),
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET
    });

    const res = await request(app).post('/auth/register').send({
      email: 'bad-email',
      password: '123',
      displayName: ''
    });

    expect(res.status).toBe(400);
    expect(apiErrorBodySchema.parse(res.body).error.code).toBe('VALIDATION_ERROR');
  });
});

describe('wsTicketStore', () => {
  it('enforces single-use and 30-second expiry', () => {
    let nowMs = 1_000_000;
    const store = createWsTicketStore({
      ttlMs: 30_000,
      now: () => nowMs
    });

    const first = store.issue('user-1');
    const second = store.issue('user-2');
    expect(store.size()).toBe(2);

    expect(store.consume(first.ticket)).toEqual({ userId: 'user-1' });
    expect(store.consume(first.ticket)).toBeNull();
    expect(store.size()).toBe(1);

    nowMs += 30_000;
    expect(store.consume(second.ticket)).toBeNull();
    expect(store.size()).toBe(0);
  });
});
