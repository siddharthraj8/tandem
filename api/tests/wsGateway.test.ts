import { randomUUID } from 'node:crypto';
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  authResponseSchema,
  createInviteResponseSchema,
  MAX_WS_MESSAGE_BYTES,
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
import { createOpEngine } from '../src/services/ops/opEngine.js';
import { createWsGateway, type WsGateway } from '../src/ws/gateway.js';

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

  sendRaw(raw: string): void {
    this.ws.send(raw);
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

  waitForClose(timeoutMs = 3_000): Promise<{ code: number; reason: string }> {
    if (this.ws.readyState === WebSocket.CLOSED) {
      return Promise.resolve({ code: 1000, reason: '' });
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Timed out waiting for WebSocket close'));
      }, timeoutMs);
      this.ws.once('close', (code, reason) => {
        clearTimeout(timer);
        resolve({ code, reason: reason.toString('utf8') });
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

describe('WebSocket gateway', () => {
  let sql: DbClient;
  let server: HttpServer;
  let gateway: WsGateway;
  let wsTicketStore: WsTicketStore;
  let baseHttpUrl: string;
  let baseWsUrl: string;
  let logs: string[];
  let nowMs: number;

  beforeAll(async () => {
    sql = createDbClient(TEST_DB_URL);
    await runMigrations(sql);
  });

  beforeEach(async () => {
    await sql`TRUNCATE TABLE ops, cards, columns, invites, board_members, boards, users CASCADE`;
    logs = [];
    nowMs = 1_700_000_000_000;
    wsTicketStore = createWsTicketStore({ now: () => nowMs });
    const logger = createLogger({
      level: 'debug',
      write: (line) => logs.push(line)
    });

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
      opRateLimitPerSec: 10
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
    expect(res.status).toBe(200);
    return wsTicketResponseSchema.parse(res.body).ticket;
  }

  async function setupBoard() {
    const owner = await registerUser('owner@tandem.dev', 'Sid');
    const editor = await registerUser('editor@tandem.dev', 'Maya');
    const viewer = await registerUser('viewer@tandem.dev', 'Noah');
    const outsider = await registerUser('outsider@tandem.dev', 'Zoe');

    const boardRes = await request(baseHttpUrl)
      .post('/boards')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Sprint board' });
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

    return { boardId, owner, editor, viewer, outsider };
  }

  it('requires valid single-use ticket and enforces non-member isolation on hello', async () => {
    const { boardId, owner, outsider } = await setupBoard();

    await expect(TestWsClient.connect(baseWsUrl)).rejects.toThrow(/401/);
    await expect(TestWsClient.connect(`${baseWsUrl}?ticket=invalid`)).rejects.toThrow(/401/);

    const expiredTicket = await getTicket(owner.token);
    nowMs += 31_000;
    await expect(TestWsClient.connect(`${baseWsUrl}?ticket=${expiredTicket}`)).rejects.toThrow(
      /401/
    );

    const singleUseTicket = await getTicket(owner.token);
    const ownerClient = await TestWsClient.connect(`${baseWsUrl}?ticket=${singleUseTicket}`);
    await expect(TestWsClient.connect(`${baseWsUrl}?ticket=${singleUseTicket}`)).rejects.toThrow(
      /401/
    );
    await ownerClient.close();

    const outsiderTicket = await getTicket(outsider.token);
    const outsiderClient = await TestWsClient.connect(`${baseWsUrl}?ticket=${outsiderTicket}`);
    const closedPromise = outsiderClient.waitForClose();
    outsiderClient.send({ type: 'hello', boardId, lastSeq: 0 });
    const errMsg = await outsiderClient.nextMessage((m) => m.type === 'error');
    expect(errMsg).toEqual({
      type: 'error',
      code: 'FORBIDDEN',
      message: 'Board not found or access denied.'
    });
    const closed = await closedPromise;
    expect(closed.code).toBe(4003);

    const joinedLogs = logs.join('\n');
    expect(joinedLogs).not.toContain(singleUseTicket);
    expect(joinedLogs).not.toContain(outsiderTicket);
    expect(joinedLogs).not.toContain(expiredTicket);
  });

  it('delivers replay when within 1000 ops and snapshot when stale or ahead', async () => {
    const { boardId, owner, editor } = await setupBoard();
    const engine = createOpEngine(sql);
    const colId = randomUUID();

    await engine.applyClientOp({
      boardId,
      actorId: owner.user.id,
      opId: randomUUID(),
      op: { type: 'column.create', columnId: colId, title: 'To do' }
    });
    await engine.applyClientOp({
      boardId,
      actorId: owner.user.id,
      opId: randomUUID(),
      op: { type: 'card.create', cardId: randomUUID(), columnId: colId, title: 'Card 1' }
    });
    await engine.applyClientOp({
      boardId,
      actorId: owner.user.id,
      opId: randomUUID(),
      op: { type: 'card.create', cardId: randomUUID(), columnId: colId, title: 'Card 2' }
    });

    const t1 = await getTicket(editor.token);
    const replayClient = await TestWsClient.connect(`${baseWsUrl}?ticket=${t1}`);
    replayClient.send({ type: 'hello', boardId, lastSeq: 1 });
    const replayMsg = await replayClient.nextMessage((m) => m.type === 'replay');
    expect(replayMsg.type).toBe('replay');
    if (replayMsg.type === 'replay') {
      expect(replayMsg.seq).toBe(3);
      expect(replayMsg.ops.map((o) => o.seq)).toEqual([2, 3]);
    }
    await replayClient.close();

    const t2 = await getTicket(editor.token);
    const aheadClient = await TestWsClient.connect(`${baseWsUrl}?ticket=${t2}`);
    aheadClient.send({ type: 'hello', boardId, lastSeq: 99 });
    const snapshotAhead = await aheadClient.nextMessage((m) => m.type === 'snapshot');
    expect(snapshotAhead.type).toBe('snapshot');
    if (snapshotAhead.type === 'snapshot') {
      expect(snapshotAhead.seq).toBe(3);
      expect(snapshotAhead.state.cardOrderByColumn[colId]).toHaveLength(2);
    }
    await aheadClient.close();

    await sql`UPDATE boards SET seq = 1005 WHERE id = ${boardId}`;
    const t3 = await getTicket(editor.token);
    const staleClient = await TestWsClient.connect(`${baseWsUrl}?ticket=${t3}`);
    staleClient.send({ type: 'hello', boardId, lastSeq: 3 });
    const snapshotStale = await staleClient.nextMessage((m) => m.type === 'snapshot');
    expect(snapshotStale.type).toBe('snapshot');
    if (snapshotStale.type === 'snapshot') {
      expect(snapshotStale.seq).toBe(1005);
    }
    await staleClient.close();
  });

  it('broadcasts committed ops in seq order, never broadcasts failed ops, and supports idempotent resend', async () => {
    const { boardId, owner, editor, viewer } = await setupBoard();

    const ownerClient = await TestWsClient.connect(`${baseWsUrl}?ticket=${await getTicket(owner.token)}`);
    const editorClient = await TestWsClient.connect(`${baseWsUrl}?ticket=${await getTicket(editor.token)}`);
    const viewerClient = await TestWsClient.connect(`${baseWsUrl}?ticket=${await getTicket(viewer.token)}`);

    ownerClient.send({ type: 'hello', boardId, lastSeq: 0 });
    editorClient.send({ type: 'hello', boardId, lastSeq: 0 });
    viewerClient.send({ type: 'hello', boardId, lastSeq: 0 });

    await ownerClient.nextMessage((m) => m.type === 'replay');
    await editorClient.nextMessage((m) => m.type === 'replay');
    await viewerClient.nextMessage((m) => m.type === 'replay');

    const colId = randomUUID();
    const createColOpId = randomUUID();
    ownerClient.send({
      type: 'op',
      opId: createColOpId,
      op: { type: 'column.create', columnId: colId, title: 'To do' }
    });

    const ownerOp1 = await ownerClient.nextMessage((m) => m.type === 'op');
    const editorOp1 = await editorClient.nextMessage((m) => m.type === 'op');
    const viewerOp1 = await viewerClient.nextMessage((m) => m.type === 'op');
    expect(ownerOp1).toMatchObject({ type: 'op', seq: 1, opId: createColOpId });
    expect(editorOp1).toEqual(ownerOp1);
    expect(viewerOp1).toEqual(ownerOp1);

    const editorMsgCountBefore = editorClient.messages.length;
    ownerClient.send({
      type: 'op',
      opId: createColOpId,
      op: { type: 'column.create', columnId: colId, title: 'To do' }
    });
    const dupReply = await ownerClient.nextMessage(
      (m) => m.type === 'op',
      ownerClient.messages.length
    );
    expect(dupReply).toMatchObject({ type: 'op', seq: 1, opId: createColOpId });

    const missingCardId = randomUUID();
    ownerClient.send({
      type: 'op',
      opId: randomUUID(),
      op: { type: 'card.delete', cardId: missingCardId }
    });
    const rejectMsg = await ownerClient.nextMessage((m) => m.type === 'reject');
    expect(rejectMsg).toMatchObject({ type: 'reject', code: 'NOT_FOUND' });

    viewerClient.send({
      type: 'op',
      opId: randomUUID(),
      op: { type: 'column.rename', columnId: colId, title: 'Nope' }
    });
    const viewerReject = await viewerClient.nextMessage((m) => m.type === 'reject');
    expect(viewerReject).toMatchObject({ type: 'reject', code: 'FORBIDDEN' });
    expect(
      editorClient.messages.slice(editorMsgCountBefore).filter((m) => m.type === 'op')
    ).toEqual([]);

    const parallelOps = Array.from({ length: 10 }, (_, i) => ({
      client: i % 2 === 0 ? ownerClient : editorClient,
      opId: randomUUID(),
      cardId: randomUUID(),
      title: `Parallel ${i}`
    }));

    for (const item of parallelOps) {
      item.client.send({
        type: 'op',
        opId: item.opId,
        op: {
          type: 'card.create',
          cardId: item.cardId,
          columnId: colId,
          title: item.title
        }
      });
    }

    await viewerClient.nextMessage(
      (m) => m.type === 'op' && m.seq === 11,
      0,
      5_000
    );

    const editorNewOps = editorClient.messages
      .slice(editorMsgCountBefore)
      .filter((m): m is Extract<ServerMessage, { type: 'op' }> => m.type === 'op');
    expect(editorNewOps.map((m) => m.seq)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

    await Promise.all([ownerClient.close(), editorClient.close(), viewerClient.close()]);
  });

  it('enforces role downgrades and removals immediately on live sockets', async () => {
    const { boardId, owner, editor } = await setupBoard();

    const ownerClient = await TestWsClient.connect(`${baseWsUrl}?ticket=${await getTicket(owner.token)}`);
    const editorClient = await TestWsClient.connect(`${baseWsUrl}?ticket=${await getTicket(editor.token)}`);

    ownerClient.send({ type: 'hello', boardId, lastSeq: 0 });
    editorClient.send({ type: 'hello', boardId, lastSeq: 0 });
    await ownerClient.nextMessage((m) => m.type === 'replay');
    await editorClient.nextMessage((m) => m.type === 'replay');

    const downgradeRes = await request(baseHttpUrl)
      .patch(`/boards/${boardId}/members/${editor.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'viewer' });
    expect(downgradeRes.status).toBe(200);

    const memberUpdate = await editorClient.nextMessage((m) => m.type === 'member');
    expect(memberUpdate).toEqual({
      type: 'member',
      userId: editor.user.id,
      role: 'viewer'
    });

    editorClient.send({
      type: 'op',
      opId: randomUUID(),
      op: { type: 'column.create', columnId: randomUUID(), title: 'Blocked' }
    });
    const rejectAfterDowngrade = await editorClient.nextMessage((m) => m.type === 'reject');
    expect(rejectAfterDowngrade).toMatchObject({ type: 'reject', code: 'FORBIDDEN' });

    const closePromise = editorClient.waitForClose();
    const removeRes = await request(baseHttpUrl)
      .delete(`/boards/${boardId}/members/${editor.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(removeRes.status).toBe(200);

    const removedMsg = await ownerClient.nextMessage(
      (m) => m.type === 'member' && 'removed' in m
    );
    expect(removedMsg).toEqual({
      type: 'member',
      userId: editor.user.id,
      removed: true
    });

    const closeEvent = await closePromise;
    expect(closeEvent.code).toBe(4003);

    await ownerClient.close();
  });

  it('refuses malformed, oversized, and rate-limited messages without crashing, and drops silent sockets', async () => {
    const { boardId, owner } = await setupBoard();
    const client = await TestWsClient.connect(`${baseWsUrl}?ticket=${await getTicket(owner.token)}`);

    client.send({
      type: 'op',
      opId: randomUUID(),
      op: { type: 'column.create', columnId: randomUUID(), title: 'Early' }
    });
    const beforeHelloErr = await client.nextMessage((m) => m.type === 'error');
    expect(beforeHelloErr).toMatchObject({ type: 'error', code: 'HELLO_REQUIRED' });

    client.send({ type: 'hello', boardId, lastSeq: 0 });
    await client.nextMessage((m) => m.type === 'replay');

    const msgCount1 = client.messages.length;
    client.sendRaw('{not valid json');
    const jsonErr = await client.nextMessage((m) => m.type === 'error', msgCount1);
    expect(jsonErr).toMatchObject({ type: 'error', code: 'INVALID_MESSAGE' });

    const msgCount2 = client.messages.length;
    client.send({ type: 'op', opId: 'not-a-uuid', op: {} });
    const zodErr = await client.nextMessage((m) => m.type === 'error', msgCount2);
    expect(zodErr).toMatchObject({ type: 'error', code: 'INVALID_MESSAGE' });

    const msgCount3 = client.messages.length;
    client.sendRaw(JSON.stringify({ type: 'ping', pad: 'x'.repeat(MAX_WS_MESSAGE_BYTES) }));
    const sizeErr = await client.nextMessage((m) => m.type === 'error', msgCount3);
    expect(sizeErr).toMatchObject({ type: 'error', code: 'MESSAGE_TOO_LARGE' });

    const msgCount4 = client.messages.length;
    const colId = randomUUID();
    for (let i = 0; i < 11; i += 1) {
      client.send({
        type: 'op',
        opId: randomUUID(),
        op: { type: 'column.create', columnId: i === 0 ? colId : randomUUID(), title: `C${i}` }
      });
    }
    const rateErr = await client.nextMessage(
      (m) => m.type === 'error' && m.code === 'RATE_LIMITED',
      msgCount4
    );
    expect(rateErr).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });

    client.send({ type: 'ping' });
    const pong = await client.nextMessage((m) => m.type === 'pong');
    expect(pong).toEqual({ type: 'pong' });

    const silentClose = client.waitForClose();
    nowMs += 300;
    await silentClose;
  });
});
