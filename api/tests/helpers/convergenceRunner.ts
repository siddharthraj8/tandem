import { deepStrictEqual } from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  applyCommittedOp,
  authResponseSchema,
  boardSnapshotResponseSchema,
  committedOpSchema,
  createInviteResponseSchema,
  replayCommittedOps,
  serverMessageSchema,
  wsTicketResponseSchema,
  type BoardState,
  type ClientOp,
  type CommittedOpEnvelope,
  type ServerMessage
} from '@tandem/shared';
import request from 'supertest';
import { WebSocket } from 'ws';
import { createApp } from '../../src/app.js';
import type { DbClient } from '../../src/db/client.js';
import { createLogger } from '../../src/lib/logger.js';
import { createWsTicketStore, type WsTicketStore } from '../../src/services/auth/wsTickets.js';
import { loadBoardSnapshot } from '../../src/services/boards/stateService.js';
import { createWsGateway, type WsGateway } from '../../src/ws/gateway.js';

const TEST_JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-chars';

export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickRandom<T>(rng: () => number, items: readonly T[]): T {
  const index = Math.floor(rng() * items.length);
  return items[index]!;
}

export class ConvergingWsClient {
  readonly userId: string;
  readonly token: string;
  readonly boardId: string;
  private readonly baseHttpUrl: string;
  private readonly baseWsUrl: string;

  ws: WebSocket | null = null;
  confirmed: BoardState;
  lastSeq: number;
  resyncing = false;
  bufferedOps = new Map<number, CommittedOpEnvelope>();
  inFlightOps = new Map<string, ClientOp>();
  committedCount = 0;
  rejectedCount = 0;
  reconnectCount = 0;
  private idleWaiters: Array<() => void> = [];

  private constructor(
    userId: string,
    token: string,
    boardId: string,
    baseHttpUrl: string,
    baseWsUrl: string,
    initialState: BoardState,
    initialSeq: number
  ) {
    this.userId = userId;
    this.token = token;
    this.boardId = boardId;
    this.baseHttpUrl = baseHttpUrl;
    this.baseWsUrl = baseWsUrl;
    this.confirmed = initialState;
    this.lastSeq = initialSeq;
  }

  static async create(
    userId: string,
    token: string,
    boardId: string,
    baseHttpUrl: string,
    baseWsUrl: string
  ): Promise<ConvergingWsClient> {
    const snapRes = await request(baseHttpUrl)
      .get(`/boards/${boardId}`)
      .set('Authorization', `Bearer ${token}`);
    if (snapRes.status !== 200) {
      throw new Error(`Failed to fetch initial snapshot: ${snapRes.status}`);
    }
    const parsed = boardSnapshotResponseSchema.parse(snapRes.body);
    const client = new ConvergingWsClient(
      userId,
      token,
      boardId,
      baseHttpUrl,
      baseWsUrl,
      parsed.state,
      parsed.seq
    );
    await client.connect();
    return client;
  }

  private notifyWaiters(): void {
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const notify of waiters) {
      notify();
    }
  }

  private flushBufferedContiguous(): void {
    while (true) {
      const next = this.bufferedOps.get(this.lastSeq + 1);
      if (!next) {
        break;
      }
      this.bufferedOps.delete(this.lastSeq + 1);
      this.confirmed = applyCommittedOp(this.confirmed, next);
      this.lastSeq = next.seq;
    }
  }

  private resendInFlight(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    for (const [opId, op] of this.inFlightOps) {
      this.ws.send(JSON.stringify({ type: 'op', opId, op }));
    }
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'replay': {
        for (const envelope of msg.ops) {
          if (envelope.seq === this.lastSeq + 1) {
            this.confirmed = applyCommittedOp(this.confirmed, envelope);
            this.lastSeq = envelope.seq;
          } else if (envelope.seq > this.lastSeq + 1) {
            this.bufferedOps.set(envelope.seq, envelope);
          }
          this.inFlightOps.delete(envelope.opId);
        }
        this.lastSeq = Math.max(this.lastSeq, msg.seq);
        this.flushBufferedContiguous();
        this.resyncing = false;
        this.resendInFlight();
        this.notifyWaiters();
        return;
      }

      case 'snapshot': {
        this.confirmed = msg.state;
        this.lastSeq = msg.seq;
        for (const seq of [...this.bufferedOps.keys()]) {
          if (seq <= this.lastSeq) {
            this.bufferedOps.delete(seq);
          }
        }
        this.flushBufferedContiguous();
        this.resyncing = false;
        this.resendInFlight();
        this.notifyWaiters();
        return;
      }

      case 'op': {
        this.inFlightOps.delete(msg.opId);
        this.committedCount += 1;

        if (msg.seq <= this.lastSeq) {
          this.notifyWaiters();
          return;
        }

        if (this.resyncing || msg.seq > this.lastSeq + 1) {
          this.bufferedOps.set(msg.seq, msg);
          if (!this.resyncing) {
            this.resyncing = true;
            this.ws?.send(
              JSON.stringify({
                type: 'hello',
                boardId: this.boardId,
                lastSeq: this.lastSeq
              })
            );
          }
          this.notifyWaiters();
          return;
        }

        this.confirmed = applyCommittedOp(this.confirmed, msg);
        this.lastSeq = msg.seq;
        this.flushBufferedContiguous();
        this.notifyWaiters();
        return;
      }

      case 'reject': {
        this.inFlightOps.delete(msg.opId);
        this.rejectedCount += 1;
        this.notifyWaiters();
        return;
      }

      default:
        return;
    }
  }

  async connect(): Promise<void> {
    const ticketRes = await request(this.baseHttpUrl)
      .post('/ws-ticket')
      .set('Authorization', `Bearer ${this.token}`);
    if (ticketRes.status !== 200) {
      throw new Error(`Failed to acquire WS ticket: ${ticketRes.status}`);
    }
    const { ticket } = wsTicketResponseSchema.parse(ticketRes.body);

    const ws = await new Promise<WebSocket>((resolve, reject) => {
      const socket = new WebSocket(`${this.baseWsUrl}?ticket=${ticket}`);
      socket.once('open', () => resolve(socket));
      socket.once('error', (err) => reject(err));
    });

    this.ws = ws;
    this.resyncing = true;

    ws.on('message', (data) => {
      const parsed = serverMessageSchema.parse(JSON.parse(data.toString('utf8')));
      this.handleServerMessage(parsed);
    });

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for hello catchup')), 5_000);
      const check = () => {
        if (!this.resyncing) {
          clearTimeout(timer);
          resolve();
          return;
        }
        this.idleWaiters.push(check);
      };
      this.idleWaiters.push(check);
      ws.send(
        JSON.stringify({
          type: 'hello',
          boardId: this.boardId,
          lastSeq: this.lastSeq
        })
      );
    });
  }

  sendOp(op: ClientOp, opId: string = randomUUID()): string {
    this.inFlightOps.set(opId, op);
    if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.resyncing) {
      this.ws.send(JSON.stringify({ type: 'op', opId, op }));
    }
    return opId;
  }

  resendOp(opId: string, op: ClientOp): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.resyncing) {
      this.ws.send(JSON.stringify({ type: 'op', opId, op }));
    }
  }

  async disconnect(): Promise<void> {
    const socket = this.ws;
    this.ws = null;
    if (!socket || socket.readyState === WebSocket.CLOSED) {
      return;
    }
    await new Promise<void>((resolve) => {
      socket.once('close', () => resolve());
      socket.close();
    });
  }

  async reconnect(): Promise<void> {
    await this.disconnect();
    this.reconnectCount += 1;
    await this.connect();
  }

  waitUntilSettled(targetSeq: number, timeoutMs = 15_000): Promise<void> {
    if (
      this.inFlightOps.size === 0 &&
      !this.resyncing &&
      this.bufferedOps.size === 0 &&
      this.lastSeq >= targetSeq
    ) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(
          new Error(
            `Client ${this.userId} timed out settling (lastSeq=${this.lastSeq}, target=${targetSeq}, inFlight=${this.inFlightOps.size}, buffered=${this.bufferedOps.size}, resyncing=${this.resyncing})`
          )
        );
      }, timeoutMs);

      const check = () => {
        if (
          this.inFlightOps.size === 0 &&
          !this.resyncing &&
          this.bufferedOps.size === 0 &&
          this.lastSeq >= targetSeq
        ) {
          clearTimeout(timer);
          resolve();
          return;
        }
        this.idleWaiters.push(check);
      };
      this.idleWaiters.push(check);
    });
  }
}

export interface ConvergenceSeedSummary {
  seed: number;
  totalOpsSent: number;
  duplicateResends: number;
  reconnects: number;
  finalSeq: number;
  rejectedCount: number;
  finalColumns: number;
  finalCards: number;
  durationMs: number;
}

export interface HarnessContext {
  server: HttpServer;
  gateway: WsGateway;
  wsTicketStore: WsTicketStore;
  baseHttpUrl: string;
  baseWsUrl: string;
}

export async function startHarness(sql: DbClient): Promise<HarnessContext> {
  const wsTicketStore = createWsTicketStore();
  const logger = createLogger({ level: 'silent' });
  let gatewayRef: WsGateway | null = null;

  const app = createApp({
    sql,
    logger,
    corsOrigin: 'http://localhost:5173',
    jwtSecret: TEST_JWT_SECRET,
    wsTicketStore,
    onMemberRoleChanged: (boardId, userId, role) => {
      gatewayRef?.notifyMemberRoleChanged(boardId, userId, role);
    },
    onMemberRemoved: (boardId, userId) => {
      gatewayRef?.notifyMemberRemoved(boardId, userId);
    }
  });

  const server = createServer(app);
  const gateway = createWsGateway({
    server,
    sql,
    wsTicketStore,
    logger,
    opRateLimitPerSec: 1_000,
    presenceRateLimitPerSec: 1_000
  });
  gatewayRef = gateway;

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as AddressInfo;

  return {
    server,
    gateway,
    wsTicketStore,
    baseHttpUrl: `http://127.0.0.1:${address.port}`,
    baseWsUrl: `ws://127.0.0.1:${address.port}/ws`
  };
}

export async function stopHarness(ctx: HarnessContext): Promise<void> {
  await ctx.gateway.close();
  await new Promise<void>((resolve) => {
    ctx.server.close(() => resolve());
  });
}

function buildRandomOp(
  rng: () => number,
  knownColumns: string[],
  knownCards: string[],
  hotCards: string[],
  stateHint: BoardState
): ClientOp {
  const roll = rng();

  if (knownColumns.length < 3 || roll < 0.06) {
    const columnId = randomUUID();
    knownColumns.push(columnId);
    const afterColumnId =
      knownColumns.length > 1 && rng() < 0.5 ? pickRandom(rng, knownColumns.slice(0, -1)) : null;
    return {
      type: 'column.create',
      columnId,
      title: `Col ${Math.floor(rng() * 1000)}`,
      afterColumnId
    };
  }

  if (roll < 0.1) {
    return {
      type: 'column.rename',
      columnId: pickRandom(rng, knownColumns),
      title: `Col ${Math.floor(rng() * 1000)}`
    };
  }

  if (roll < 0.14) {
    const columnId = pickRandom(rng, knownColumns);
    const afterColumnId = rng() < 0.4 ? null : pickRandom(rng, knownColumns);
    return {
      type: 'column.move',
      columnId,
      afterColumnId
    };
  }

  if (roll < 0.17 && knownColumns.length > 3) {
    return {
      type: 'column.delete',
      columnId: pickRandom(rng, knownColumns)
    };
  }

  if (knownCards.length < 6 || roll < 0.44) {
    const cardId = randomUUID();
    knownCards.push(cardId);
    if (hotCards.length < 6) {
      hotCards.push(cardId);
    }
    const activeColumns = stateHint.columnOrder;
    const columnId =
      activeColumns.length > 0 && rng() < 0.85
        ? pickRandom(rng, activeColumns)
        : pickRandom(rng, knownColumns);
    const colCards = stateHint.cardOrderByColumn[columnId] ?? [];
    let afterCardId: string | null | undefined;
    if (colCards.length > 0 && rng() < 0.5) {
      afterCardId = pickRandom(rng, colCards);
    } else if (rng() < 0.4) {
      afterCardId = null;
    }

    return {
      type: 'card.create',
      cardId,
      columnId,
      title: `Task ${Math.floor(rng() * 10000)}`,
      description: rng() < 0.4 ? `Desc ${Math.floor(rng() * 100)}` : '',
      ...(afterCardId !== undefined ? { afterCardId } : {})
    };
  }

  const cardPool = hotCards.length > 0 && rng() < 0.6 ? hotCards : knownCards;
  const targetCardId = pickRandom(rng, cardPool);
  const existingCard = stateHint.cardsById[targetCardId];

  if (roll < 0.69) {
    const activeColumns = stateHint.columnOrder;
    const toColumnId =
      activeColumns.length > 0 && rng() < 0.9
        ? pickRandom(rng, activeColumns)
        : pickRandom(rng, knownColumns);
    const targetColCards = stateHint.cardOrderByColumn[toColumnId] ?? [];
    const afterCardId =
      targetColCards.length > 0 && rng() < 0.6 ? pickRandom(rng, targetColCards) : null;
    return {
      type: 'card.move',
      cardId: targetCardId,
      toColumnId,
      afterCardId
    };
  }

  if (roll < 0.91) {
    const editTitle = rng() < 0.5;
    const editDesc = !editTitle || rng() < 0.5;
    const currentVersion = existingCard?.descVersion ?? 0;
    const baseDescVersion =
      rng() < 0.8 ? currentVersion : Math.max(0, currentVersion - 1);
    return {
      type: 'card.update',
      cardId: targetCardId,
      ...(editTitle ? { title: `Edited ${Math.floor(rng() * 10000)}` } : {}),
      ...(editDesc
        ? {
            description: `Description ${Math.floor(rng() * 10000)}`,
            baseDescVersion
          }
        : {})
    };
  }

  return {
    type: 'card.delete',
    cardId: targetCardId
  };
}

export async function runConvergenceSeed(
  sql: DbClient,
  seed: number,
  totalOpsTarget = 300
): Promise<ConvergenceSeedSummary> {
  const startedAt = Date.now();
  await sql`TRUNCATE TABLE ops, cards, columns, invites, board_members, boards, users CASCADE`;

  const harness = await startHarness(sql);
  const rng = createSeededRng(seed);
  const clients: ConvergingWsClient[] = [];

  try {
    const users = [];
    for (let i = 0; i < 5; i += 1) {
      const res = await request(harness.baseHttpUrl).post('/auth/register').send({
        email: `fuzz-s${seed}-u${i}@tandem.dev`,
        password: 'correct-horse-battery-99',
        displayName: `User ${i}`
      });
      if (res.status !== 201) {
        throw new Error(`Register failed: ${res.status}`);
      }
      users.push(authResponseSchema.parse(res.body));
    }

    const owner = users[0]!;
    const boardRes = await request(harness.baseHttpUrl)
      .post('/boards')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: `Convergence seed ${seed}` });
    const boardId = boardRes.body.board.id as string;

    const inviteRes = await request(harness.baseHttpUrl)
      .post(`/boards/${boardId}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'editor', maxUses: 10 });
    const invite = createInviteResponseSchema.parse(inviteRes.body);

    for (let i = 1; i < 5; i += 1) {
      await request(harness.baseHttpUrl)
        .post(`/invites/${invite.token}/accept`)
        .set('Authorization', `Bearer ${users[i]!.token}`);
    }

    for (const user of users) {
      clients.push(
        await ConvergingWsClient.create(
          user.user.id,
          user.token,
          boardId,
          harness.baseHttpUrl,
          harness.baseWsUrl
        )
      );
    }

    const initialState = structuredClone(clients[0]!.confirmed);
    const knownColumns: string[] = [];
    const knownCards: string[] = [];
    const hotCards: string[] = [];
    const sentHistory: Array<{ clientIndex: number; opId: string; op: ClientOp }> = [];

    for (let i = 0; i < 3; i += 1) {
      const colId = randomUUID();
      knownColumns.push(colId);
      const client = clients[i % clients.length]!;
      const op: ClientOp = {
        type: 'column.create',
        columnId: colId,
        title: `Seed Col ${i}`
      };
      const opId = client.sendOp(op);
      sentHistory.push({ clientIndex: i % clients.length, opId, op });
    }
    await Promise.all(clients.map((c) => c.waitUntilSettled(3)));

    let totalOpsSent = 3;
    let duplicateResends = 0;
    const waves = Math.ceil((totalOpsTarget - 3) / clients.length);

    for (let wave = 0; wave < waves; wave += 1) {
      if (wave === 20 || wave === 40) {
        const reconnectingClient = clients[wave % clients.length]!;
        await reconnectingClient.disconnect();
        const opWhileOffline = buildRandomOp(
          rng,
          knownColumns,
          knownCards,
          hotCards,
          reconnectingClient.confirmed
        );
        const offlineOpId = reconnectingClient.sendOp(opWhileOffline);
        sentHistory.push({
          clientIndex: wave % clients.length,
          opId: offlineOpId,
          op: opWhileOffline
        });
        totalOpsSent += 1;

        for (let otherIdx = 0; otherIdx < clients.length; otherIdx += 1) {
          const other = clients[otherIdx]!;
          if (other === reconnectingClient) {
            continue;
          }
          const op = buildRandomOp(rng, knownColumns, knownCards, hotCards, other.confirmed);
          const opId = other.sendOp(op);
          sentHistory.push({ clientIndex: otherIdx, opId, op });
          totalOpsSent += 1;
        }

        await reconnectingClient.reconnect();
        continue;
      }

      for (let clientIdx = 0; clientIdx < clients.length; clientIdx += 1) {
        const client = clients[clientIdx]!;
        if (sentHistory.length > 0 && rng() < 0.05) {
          const prev = pickRandom(rng, sentHistory);
          clients[prev.clientIndex]!.resendOp(prev.opId, prev.op);
          duplicateResends += 1;
        }

        const op = buildRandomOp(rng, knownColumns, knownCards, hotCards, client.confirmed);
        const opId = client.sendOp(op);
        sentHistory.push({ clientIndex: clientIdx, opId, op });
        totalOpsSent += 1;
      }

      if (wave % 4 === 3) {
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
    }

    const waitDeadline = Date.now() + 20_000;
    while (clients.some((c) => c.inFlightOps.size > 0 || c.resyncing)) {
      if (Date.now() > waitDeadline) {
        throw new Error(`Seed ${seed} timed out waiting for in-flight ops to clear`);
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    const serverSnapshot = await loadBoardSnapshot(sql, boardId, owner.user.id);
    await Promise.all(clients.map((c) => c.waitUntilSettled(serverSnapshot.seq, 15_000)));

    const opRows = await sql<
      {
        seq: string | number;
        op_id: string;
        actor_id: string;
        type: string;
        payload: unknown;
        created_at: Date;
      }[]
    >`
      SELECT seq, op_id, actor_id, type, payload, created_at
      FROM ops
      WHERE board_id = ${boardId}
      ORDER BY seq ASC
    `;

    const expectedSeqs = Array.from({ length: serverSnapshot.seq }, (_, i) => i + 1);
    const actualSeqs = opRows.map((row) => Number(row.seq));
    if (
      actualSeqs.length !== expectedSeqs.length ||
      actualSeqs.some((s, idx) => s !== expectedSeqs[idx])
    ) {
      throw new Error(
        `Seed ${seed}: seq gap detected (expected 1..${serverSnapshot.seq}, got ${actualSeqs.length} rows)`
      );
    }

    const envelopes: CommittedOpEnvelope[] = opRows.map((row) => {
      const rawPayload =
        typeof row.payload === 'string'
          ? (JSON.parse(row.payload) as Record<string, unknown>)
          : (row.payload as Record<string, unknown>);
      return {
        seq: Number(row.seq),
        opId: row.op_id,
        actorId: row.actor_id,
        createdAt: row.created_at.toISOString(),
        op: committedOpSchema.parse({ ...rawPayload, type: row.type })
      };
    });

    const replayedState = replayCommittedOps(initialState, envelopes);
    deepStrictEqual(replayedState, serverSnapshot.state);

    for (let i = 0; i < clients.length; i += 1) {
      const client = clients[i]!;
      if (client.lastSeq !== serverSnapshot.seq) {
        throw new Error(
          `Seed ${seed}: client ${i} lastSeq ${client.lastSeq} !== server seq ${serverSnapshot.seq}`
        );
      }
      deepStrictEqual(client.confirmed, serverSnapshot.state);
    }

    const rejectedCount = clients.reduce((sum, c) => sum + c.rejectedCount, 0);
    const reconnects = clients.reduce((sum, c) => sum + c.reconnectCount, 0);

    return {
      seed,
      totalOpsSent,
      duplicateResends,
      reconnects,
      finalSeq: serverSnapshot.seq,
      rejectedCount,
      finalColumns: serverSnapshot.state.columnOrder.length,
      finalCards: Object.keys(serverSnapshot.state.cardsById).length,
      durationMs: Date.now() - startedAt
    };
  } finally {
    await Promise.all(clients.map((c) => c.disconnect()));
    await stopHarness(harness);
  }
}
