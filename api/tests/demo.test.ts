import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  authResponseSchema,
  boardSnapshotResponseSchema,
  committedOpSchema,
  replayCommittedOps,
  serverMessageSchema,
  wsTicketResponseSchema,
  type CommittedOpEnvelope,
  type ServerMessage
} from '@tandem/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import { createDbClient, type DbClient } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { createLogger } from '../src/lib/logger.js';
import { createWsTicketStore, type WsTicketStore } from '../src/services/auth/wsTickets.js';
import { DemoBotManager } from '../src/services/demo/demoBot.js';
import { DEMO_BOT_DISPLAY_NAME, DEMO_BOT_EMAIL } from '../src/services/demo/demoService.js';
import { createWsGateway, type WsGateway } from '../src/ws/gateway.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://tandem:tandem@localhost:5433/tandem_test';
const TEST_JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-chars';

class DemoWsClient {
  readonly ws: WebSocket;
  readonly messages: ServerMessage[] = [];
  private waiters: Array<{
    predicate: (msg: ServerMessage) => boolean;
    resolve: (msg: ServerMessage) => void;
    reject: (err: Error) => void;
  }> = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data) => {
      const parsed = serverMessageSchema.parse(JSON.parse(data.toString('utf8')));
      this.messages.push(parsed);
      const remaining: typeof this.waiters = [];
      for (const waiter of this.waiters) {
        if (waiter.predicate(parsed)) {
          waiter.resolve(parsed);
        } else {
          remaining.push(waiter);
        }
      }
      this.waiters = remaining;
    });
  }

  static connect(url: string): Promise<DemoWsClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const client = new DemoWsClient(ws);
      ws.once('open', () => resolve(client));
      ws.once('error', (err) => reject(err));
    });
  }

  send(payload: unknown): void {
    this.ws.send(JSON.stringify(payload));
  }

  nextMessage(
    predicate: (msg: ServerMessage) => boolean,
    startIndex = 0,
    timeoutMs = 3_000
  ): Promise<ServerMessage> {
    for (let i = startIndex; i < this.messages.length; i += 1) {
      const msg = this.messages[i]!;
      if (predicate(msg)) {
        return Promise.resolve(msg);
      }
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.resolve !== resolve);
        reject(new Error('Timed out waiting for WebSocket message'));
      }, timeoutMs);

      this.waiters.push({
        predicate,
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        }
      });
    });
  }

  close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.ws.once('close', () => resolve());
      this.ws.close();
    });
  }
}

describe('POST /demo and DemoBotManager', () => {
  let sql: DbClient;
  let server: HttpServer;
  let gateway: WsGateway;
  let botManager: DemoBotManager;
  let wsTicketStore: WsTicketStore;
  let baseHttpUrl: string;
  let baseWsUrl: string;

  beforeAll(async () => {
    sql = createDbClient(TEST_DB_URL);
    await runMigrations(sql);
  });

  beforeEach(async () => {
    await sql`TRUNCATE TABLE ops, cards, columns, invites, board_members, boards, users CASCADE`;
    wsTicketStore = createWsTicketStore();
    const logger = createLogger({ level: 'silent' });
    const app = createApp({
      sql,
      logger,
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET,
      wsTicketStore
    });
    server = createServer(app);
    gateway = createWsGateway({
      server,
      sql,
      wsTicketStore,
      logger,
      presenceBroadcastHz: 50,
      onSessionJoin: (session, boardId) => {
        void botManager.handleHumanJoin(session, boardId);
      },
      onSessionLeave: (session, boardId) => {
        botManager.handleHumanLeave(session, boardId);
      }
    });
    botManager = new DemoBotManager({
      sql,
      rooms: gateway.rooms,
      presence: gateway.presence,
      logger,
      stepIntervalMs: 120,
      previewHoldMs: 50
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    baseHttpUrl = `http://127.0.0.1:${port}`;
    baseWsUrl = `ws://127.0.0.1:${port}/ws`;
  });

  afterEach(async () => {
    botManager.close();
    await gateway.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterAll(async () => {
    await sql`TRUNCATE TABLE ops, cards, columns, invites, board_members, boards, users CASCADE`;
    await sql.end();
  });

  it('requires auth, seeds realistic startup board with Maya (bot), and drives live bot presence + moves', async () => {
    const unauth = await request(baseHttpUrl).post('/demo').send();
    expect(unauth.status).toBe(401);

    const reg = authResponseSchema.parse(
      (
        await request(baseHttpUrl).post('/auth/register').send({
          email: 'visitor@tandem.dev',
          password: 'correct-horse-battery-99',
          displayName: 'Sid'
        })
      ).body
    );

    const demoRes = await request(baseHttpUrl)
      .post('/demo')
      .set('Authorization', `Bearer ${reg.token}`)
      .send();
    expect(demoRes.status).toBe(201);
    const boardId = demoRes.body.board.id as string;

    const snapRes = await request(baseHttpUrl)
      .get(`/boards/${boardId}`)
      .set('Authorization', `Bearer ${reg.token}`);
    expect(snapRes.status).toBe(200);
    const snapshot = boardSnapshotResponseSchema.parse(snapRes.body);

    const botMember = snapshot.state.members.find((m) => m.displayName === DEMO_BOT_DISPLAY_NAME);
    expect(botMember).toBeDefined();
    expect(botMember?.role).toBe('editor');
    expect(botMember?.markerIndex).toBe(1);

    const columnTitles = snapshot.state.columnOrder.map(
      (id) => snapshot.state.columnsById[id]?.title
    );
    expect(columnTitles).toEqual(['To do', 'In progress', 'Review']);
    const cardTitles = Object.values(snapshot.state.cardsById).map((c) => c.title);
    expect(cardTitles).toContain('Draft pricing page');
    expect(cardTitles).toContain('Fix login redirect on Safari');
    expect(cardTitles).toContain('Interview 3 users');

    const opRows = await sql<
      {
        seq: string | number;
        op_id: string;
        actor_id: string;
        type: string;
        payload: Record<string, unknown>;
        created_at: Date;
      }[]
    >`
      SELECT seq, op_id, actor_id, type, payload, created_at
      FROM ops
      WHERE board_id = ${boardId}
      ORDER BY seq ASC
    `;
    const envelopes: CommittedOpEnvelope[] = opRows.map((row) => ({
      seq: Number(row.seq),
      opId: row.op_id,
      actorId: row.actor_id,
      createdAt: row.created_at.toISOString(),
      op: committedOpSchema.parse({ ...row.payload, type: row.type })
    }));
    const replayed = replayCommittedOps(
      {
        ...snapshot.state,
        board: { ...snapshot.state.board, seq: 0 },
        columnsById: {},
        columnOrder: [],
        cardsById: {},
        cardOrderByColumn: {}
      },
      envelopes
    );
    expect(replayed.columnOrder).toEqual(snapshot.state.columnOrder);
    expect(Object.keys(replayed.cardsById).sort()).toEqual(
      Object.keys(snapshot.state.cardsById).sort()
    );

    const ticketRes = await request(baseHttpUrl)
      .post('/ws-ticket')
      .set('Authorization', `Bearer ${reg.token}`)
      .send();
    const { ticket } = wsTicketResponseSchema.parse(ticketRes.body);

    const client = await DemoWsClient.connect(`${baseWsUrl}?ticket=${encodeURIComponent(ticket)}`);
    client.send({ type: 'hello', boardId, lastSeq: snapshot.seq });

    await client.nextMessage((msg) => msg.type === 'replay');

    const botOnlinePresence = await client.nextMessage(
      (msg) =>
        msg.type === 'presence' &&
        msg.members.some((m) => m.userId === botMember!.userId && m.online)
    );
    expect(botOnlinePresence.type).toBe('presence');

    const botEditingOrDrag = await client.nextMessage(
      (msg) =>
        msg.type === 'presence' &&
        msg.members.some(
          (m) =>
            m.userId === botMember!.userId &&
            (m.editingCardId !== null || m.drag !== null)
        )
    );
    expect(botEditingOrDrag.type).toBe('presence');

    const botMovedOp = await client.nextMessage(
      (msg) =>
        msg.type === 'op' &&
        msg.actorId === botMember!.userId &&
        msg.op.type === 'card.move'
    );
    expect(botMovedOp.type).toBe('op');

    await client.close();
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(gateway.presence.getRoomSnapshot(boardId)).toEqual([]);

    const botUserRows = await sql<{ id: string }[]>`
      SELECT id FROM users WHERE email = ${DEMO_BOT_EMAIL}
    `;
    expect(botUserRows).toHaveLength(1);
  });
});
