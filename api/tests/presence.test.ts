import { randomUUID } from 'node:crypto';
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  authResponseSchema,
  createInviteResponseSchema,
  serverMessageSchema,
  wsTicketResponseSchema,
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
import { createWsGateway, type WsGateway } from '../src/ws/gateway.js';
import { PresenceManager } from '../src/ws/presence.js';
import { RoomManager, type RoomSession } from '../src/ws/rooms.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://tandem:tandem@localhost:5433/tandem_test';
const TEST_JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-chars';

class TestWsClient {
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

  static connect(url: string): Promise<TestWsClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const client = new TestWsClient(ws);
      ws.once('open', () => resolve(client));
      ws.once('error', (err) => reject(err));
      ws.once('unexpected-response', (_req, res) => {
        reject(new Error(`Unexpected HTTP status ${res.statusCode}`));
      });
    });
  }

  send(payload: unknown): void {
    this.ws.send(JSON.stringify(payload));
  }

  nextMessage(
    predicate: (msg: ServerMessage) => boolean = () => true,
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

  waitForClose(timeoutMs = 3_000): Promise<{ code: number }> {
    if (this.ws.readyState === WebSocket.CLOSED) {
      return Promise.resolve({ code: 1000 });
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Timed out waiting for WebSocket close'));
      }, timeoutMs);
      this.ws.once('close', (code) => {
        clearTimeout(timer);
        resolve({ code });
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

describe('PresenceManager unit behavior', () => {
  it('coalesces rapid bursts to <= 15 broadcasts/sec and handles multi-session users', async () => {
    const rooms = new RoomManager();
    const presence = new PresenceManager({
      rooms,
      broadcastHz: 15
    });

    const receivedA: ServerMessage[] = [];
    const sessionA: RoomSession = {
      id: 'sess-a',
      userId: 'user-a',
      boardId: null,
      loadingHello: false,
      bufferedWhileHello: [],
      send: (msg) => receivedA.push(msg),
      close: () => {}
    };
    const sessionB1: RoomSession = {
      id: 'sess-b1',
      userId: 'user-b',
      boardId: null,
      loadingHello: false,
      bufferedWhileHello: [],
      send: () => {},
      close: () => {}
    };
    const sessionB2: RoomSession = {
      id: 'sess-b2',
      userId: 'user-b',
      boardId: null,
      loadingHello: false,
      bufferedWhileHello: [],
      send: () => {},
      close: () => {}
    };

    rooms.beginHello('board-1', sessionA);
    rooms.finishHello('board-1', sessionA, 0);
    presence.joinSession('board-1', sessionA);

    rooms.beginHello('board-1', sessionB1);
    rooms.finishHello('board-1', sessionB1, 0);
    presence.joinSession('board-1', sessionB1);

    rooms.beginHello('board-1', sessionB2);
    rooms.finishHello('board-1', sessionB2, 0);
    presence.joinSession('board-1', sessionB2);

    const beforeBurstCount = receivedA.length;
    for (let i = 0; i < 30; i += 1) {
      presence.updateSession('board-1', sessionB1, {
        drag: {
          cardId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          columnId: '11111111-1111-4111-8111-111111111111',
          afterCardId: null
        }
      });
    }

    await new Promise((resolve) => setTimeout(resolve, 120));

    const burstMessages = receivedA
      .slice(beforeBurstCount)
      .filter((m): m is Extract<ServerMessage, { type: 'presence' }> => m.type === 'presence');
    expect(burstMessages.length).toBeLessThanOrEqual(2);
    const latestB = burstMessages[burstMessages.length - 1]?.members.find(
      (m) => m.userId === 'user-b'
    );
    expect(latestB?.drag?.cardId).toBe('00000000-0000-4000-8000-000000000029');

    presence.leaveSession('board-1', sessionB1.id);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(
      presence.getRoomSnapshot('board-1').find((m) => m.userId === 'user-b')?.online
    ).toBe(true);

    presence.leaveSession('board-1', sessionB2.id);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(
      presence.getRoomSnapshot('board-1').find((m) => m.userId === 'user-b')?.online
    ).toBe(false);

    presence.close();
  });
});

describe('WebSocket presence integration', () => {
  let sql: DbClient;
  let server: HttpServer;
  let gateway: WsGateway;
  let wsTicketStore: WsTicketStore;
  let baseHttpUrl: string;
  let baseWsUrl: string;
  let nowMs: number;

  beforeAll(async () => {
    sql = createDbClient(TEST_DB_URL);
    await runMigrations(sql);
  });

  beforeEach(async () => {
    await sql`TRUNCATE TABLE ops, cards, columns, invites, board_members, boards, users CASCADE`;
    nowMs = 1_700_000_000_000;
    wsTicketStore = createWsTicketStore({ now: () => nowMs });
    const logger = createLogger({ level: 'silent' });

    const app = createApp({
      sql,
      logger,
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET,
      wsTicketStore,
      onMemberRoleChanged: (boardId, userId, role) => {
        gateway.notifyMemberRoleChanged(boardId, userId, role);
      },
      onMemberRemoved: (boardId, userId) => {
        gateway.notifyMemberRemoved(boardId, userId);
      }
    });

    server = createServer(app);
    gateway = createWsGateway({
      server,
      sql,
      wsTicketStore,
      logger,
      now: () => nowMs,
      heartbeatTimeoutMs: 250,
      heartbeatCheckIntervalMs: 40,
      presenceRateLimitPerSec: 20,
      presenceBroadcastHz: 15
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address() as AddressInfo;
    baseHttpUrl = `http://127.0.0.1:${address.port}`;
    baseWsUrl = `ws://127.0.0.1:${address.port}/ws`;
  });

  afterEach(async () => {
    await gateway.close();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  afterAll(async () => {
    await sql`TRUNCATE TABLE ops, cards, columns, invites, board_members, boards, users CASCADE`;
    await sql.end();
  });

  async function registerUser(email: string, displayName: string) {
    const res = await request(baseHttpUrl).post('/auth/register').send({
      email,
      password: 'correct-horse-battery-99',
      displayName
    });
    return authResponseSchema.parse(res.body);
  }

  async function getTicket(token: string) {
    const res = await request(baseHttpUrl)
      .post('/ws-ticket')
      .set('Authorization', `Bearer ${token}`);
    return wsTicketResponseSchema.parse(res.body).ticket;
  }

  it('syncs joins, editing, drags, disconnects, silent timeouts, and writes nothing to Postgres', async () => {
    const owner = await registerUser('owner@tandem.dev', 'Sid');
    const editor = await registerUser('editor@tandem.dev', 'Maya');
    const viewer = await registerUser('viewer@tandem.dev', 'Noah');

    const boardRes = await request(baseHttpUrl)
      .post('/boards')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Presence board' });
    const boardId = boardRes.body.board.id as string;

    const editorInv = createInviteResponseSchema.parse(
      (
        await request(baseHttpUrl)
          .post(`/boards/${boardId}/invites`)
          .set('Authorization', `Bearer ${owner.token}`)
          .send({ role: 'editor' })
      ).body
    );
    await request(baseHttpUrl)
      .post(`/invites/${editorInv.token}/accept`)
      .set('Authorization', `Bearer ${editor.token}`);

    const viewerInv = createInviteResponseSchema.parse(
      (
        await request(baseHttpUrl)
          .post(`/boards/${boardId}/invites`)
          .set('Authorization', `Bearer ${owner.token}`)
          .send({ role: 'viewer' })
      ).body
    );
    await request(baseHttpUrl)
      .post(`/invites/${viewerInv.token}/accept`)
      .set('Authorization', `Bearer ${viewer.token}`);

    const ownerClient = await TestWsClient.connect(`${baseWsUrl}?ticket=${await getTicket(owner.token)}`);
    ownerClient.send({ type: 'hello', boardId, lastSeq: 0 });
    await ownerClient.nextMessage((m) => m.type === 'replay');
    await ownerClient.nextMessage((m) => m.type === 'presence');

    const editorClient = await TestWsClient.connect(`${baseWsUrl}?ticket=${await getTicket(editor.token)}`);
    editorClient.send({ type: 'hello', boardId, lastSeq: 0 });
    await editorClient.nextMessage((m) => m.type === 'replay');

    const joinPresence = await ownerClient.nextMessage(
      (m) =>
        m.type === 'presence' &&
        m.members.some((u) => u.userId === editor.user.id && u.online)
    );
    expect(joinPresence.type).toBe('presence');

    const cardId = randomUUID();
    const colId = randomUUID();
    editorClient.send({
      type: 'presence',
      editingCardId: cardId,
      drag: { cardId, columnId: colId, afterCardId: null }
    });

    const editDragPresence = await ownerClient.nextMessage(
      (m) =>
        m.type === 'presence' &&
        m.members.some(
          (u) =>
            u.userId === editor.user.id &&
            u.editingCardId === cardId &&
            u.drag?.columnId === colId
        )
    );
    expect(editDragPresence.type).toBe('presence');

    const viewerClient = await TestWsClient.connect(`${baseWsUrl}?ticket=${await getTicket(viewer.token)}`);
    viewerClient.send({ type: 'hello', boardId, lastSeq: 0 });
    await viewerClient.nextMessage((m) => m.type === 'replay');

    viewerClient.send({
      type: 'presence',
      editingCardId: cardId
    });
    const viewerForbidden = await viewerClient.nextMessage((m) => m.type === 'error');
    expect(viewerForbidden).toMatchObject({ type: 'error', code: 'FORBIDDEN' });

    await viewerClient.close();
    const viewerOffline = await ownerClient.nextMessage(
      (m) =>
        m.type === 'presence' &&
        m.members.some((u) => u.userId === viewer.user.id && !u.online)
    );
    expect(viewerOffline.type).toBe('presence');

    const editorSilentClose = editorClient.waitForClose();
    nowMs += 200;
    ownerClient.send({ type: 'ping' });
    await ownerClient.nextMessage((m) => m.type === 'pong');
    nowMs += 100;
    await editorSilentClose;

    const editorOffline = await ownerClient.nextMessage(
      (m) =>
        m.type === 'presence' &&
        m.members.some(
          (u) =>
            u.userId === editor.user.id &&
            !u.online &&
            u.editingCardId === null &&
            u.drag === null
        )
    );
    expect(editorOffline.type).toBe('presence');

    const opsCount = await sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM ops WHERE board_id = ${boardId}
    `;
    const boardSeq = await sql<{ seq: string | number }[]>`
      SELECT seq FROM boards WHERE id = ${boardId}
    `;
    expect(opsCount[0]?.count).toBe(0);
    expect(Number(boardSeq[0]?.seq)).toBe(0);

    await ownerClient.close();
  });

  it('enforces per-connection presence rate limits of 20 messages per second', async () => {
    const owner = await registerUser('owner@tandem.dev', 'Sid');
    const boardRes = await request(baseHttpUrl)
      .post('/boards')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Rate limit board' });
    const boardId = boardRes.body.board.id as string;

    const client = await TestWsClient.connect(`${baseWsUrl}?ticket=${await getTicket(owner.token)}`);
    client.send({ type: 'hello', boardId, lastSeq: 0 });
    await client.nextMessage((m) => m.type === 'replay');
    await client.nextMessage((m) => m.type === 'presence');

    const msgCountBefore = client.messages.length;
    const colId = randomUUID();
    for (let i = 0; i < 25; i += 1) {
      client.send({
        type: 'presence',
        drag: { cardId: randomUUID(), columnId: colId, afterCardId: null }
      });
    }

    const rateErr = await client.nextMessage(
      (m) => m.type === 'error' && m.code === 'RATE_LIMITED',
      msgCountBefore
    );
    expect(rateErr).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });

    await client.close();
  });
});
