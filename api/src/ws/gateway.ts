import { randomUUID } from 'node:crypto';
import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  clientMessageSchema,
  committedOpSchema,
  MAX_REPLAY_OPS,
  MAX_WS_MESSAGE_BYTES,
  WS_HEARTBEAT_TIMEOUT_MS,
  WS_OP_RATE_LIMIT_PER_SEC,
  type BoardRole,
  type ClientMessage,
  type CommittedOpEnvelope,
  type ServerMessage
} from '@tandem/shared';
import type postgres from 'postgres';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import type { DbClient } from '../db/client.js';
import type { Logger } from '../lib/logger.js';
import type { WsTicketStore } from '../services/auth/wsTickets.js';
import { loadBoardSnapshot } from '../services/boards/stateService.js';
import { createOpEngine } from '../services/ops/opEngine.js';
import { RoomManager, type RoomSession, type ServerOpMessage } from './rooms.js';

export interface CreateWsGatewayOptions {
  server: HttpServer;
  sql: DbClient;
  wsTicketStore: WsTicketStore;
  logger: Logger;
  now?: () => number;
  heartbeatTimeoutMs?: number;
  heartbeatCheckIntervalMs?: number;
  opRateLimitPerSec?: number;
  maxMessageBytes?: number;
  onPresenceMessage?: (
    session: RoomSession,
    message: Extract<ClientMessage, { type: 'presence' }>
  ) => void;
  onSessionLeave?: (session: RoomSession, boardId: string) => void;
}

export interface WsGateway {
  rooms: RoomManager;
  notifyMemberRoleChanged(boardId: string, userId: string, role: BoardRole): void;
  notifyMemberRemoved(boardId: string, userId: string): void;
  close(): Promise<void>;
}

interface SocketSession extends RoomSession {
  ws: WebSocket;
  lastSeenAtMs: number;
  opTimestampsMs: number[];
}

interface ReplayQueryRow {
  seq: string | number;
  op_id: string;
  actor_id: string;
  type: string;
  payload: unknown;
  created_at: Date;
}

function rawDataByteLength(data: RawData): number {
  if (typeof data === 'string') {
    return Buffer.byteLength(data, 'utf8');
  }
  if (Array.isArray(data)) {
    return data.reduce((sum, buf) => sum + buf.byteLength, 0);
  }
  if (data instanceof ArrayBuffer) {
    return data.byteLength;
  }
  return data.byteLength;
}

function rawDataToUtf8(data: RawData): string {
  if (typeof data === 'string') {
    return data;
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString('utf8');
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString('utf8');
  }
  return data.toString('utf8');
}

export function createWsGateway(options: CreateWsGatewayOptions): WsGateway {
  const now = options.now ?? Date.now;
  const heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? WS_HEARTBEAT_TIMEOUT_MS;
  const heartbeatCheckIntervalMs =
    options.heartbeatCheckIntervalMs ?? Math.max(50, Math.min(5_000, Math.floor(heartbeatTimeoutMs / 3)));
  const opRateLimitPerSec = options.opRateLimitPerSec ?? WS_OP_RATE_LIMIT_PER_SEC;
  const maxMessageBytes = options.maxMessageBytes ?? MAX_WS_MESSAGE_BYTES;

  const rooms = new RoomManager();
  const opEngine = createOpEngine(options.sql);
  const allSessions = new Set<SocketSession>();

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxMessageBytes * 4
  });

  function sendJson(ws: WebSocket, message: ServerMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }

  function rejectUpgrade(socket: Duplex, statusLine: string): void {
    socket.write(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\n\r\n`);
    socket.destroy();
  }

  async function loadCatchup(
    boardId: string,
    userId: string,
    lastSeq: number
  ): Promise<
    | { kind: 'forbidden' }
    | { kind: 'replay'; ops: CommittedOpEnvelope[]; seq: number }
    | { kind: 'snapshot'; state: Awaited<ReturnType<typeof loadBoardSnapshot>>['state']; seq: number }
  > {
    const catchup = await options.sql.begin(
      'ISOLATION LEVEL REPEATABLE READ READ ONLY',
      async (tx) => {
        const txSql = tx as unknown as postgres.Sql;

        const boardRows = await txSql<{ seq: string | number }[]>`
          SELECT b.seq
          FROM boards b
          JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = ${userId}
          WHERE b.id = ${boardId} AND b.deleted_at IS NULL
        `;
        const boardRow = boardRows[0];
        if (!boardRow) {
          return { kind: 'forbidden' as const };
        }

        const currentSeq = Number(boardRow.seq);
        if (lastSeq > currentSeq || currentSeq - lastSeq > MAX_REPLAY_OPS) {
          return { kind: 'need_snapshot' as const, seq: currentSeq };
        }

        const opRows = await txSql<ReplayQueryRow[]>`
          SELECT seq, op_id, actor_id, type, payload, created_at
          FROM ops
          WHERE board_id = ${boardId} AND seq > ${lastSeq} AND seq <= ${currentSeq}
          ORDER BY seq ASC
        `;

        const ops: CommittedOpEnvelope[] = opRows.map((row) => {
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

        return {
          kind: 'replay' as const,
          ops,
          seq: currentSeq
        };
      }
    );

    if (catchup.kind !== 'need_snapshot') {
      return catchup;
    }

    const snapshot = await loadBoardSnapshot(options.sql, boardId, userId);
    return {
      kind: 'snapshot',
      state: snapshot.state,
      seq: snapshot.seq
    };
  }

  function isOpRateLimited(session: SocketSession, currentTimeMs: number): boolean {
    const windowStart = currentTimeMs - 1_000;
    while (
      session.opTimestampsMs.length > 0 &&
      session.opTimestampsMs[0]! <= windowStart
    ) {
      session.opTimestampsMs.shift();
    }
    if (session.opTimestampsMs.length >= opRateLimitPerSec) {
      return true;
    }
    session.opTimestampsMs.push(currentTimeMs);
    return false;
  }

  async function handleHello(
    session: SocketSession,
    msg: Extract<ClientMessage, { type: 'hello' }>
  ): Promise<void> {
    if (session.boardId && session.boardId !== msg.boardId) {
      const oldBoardId = session.boardId;
      rooms.leave(session);
      options.onSessionLeave?.(session, oldBoardId);
    }

    rooms.beginHello(msg.boardId, session);
    try {
      const catchup = await loadCatchup(msg.boardId, session.userId, msg.lastSeq);
      if (session.ws.readyState !== WebSocket.OPEN) {
        rooms.leave(session);
        return;
      }

      if (catchup.kind === 'forbidden') {
        rooms.leave(session);
        session.send({
          type: 'error',
          code: 'FORBIDDEN',
          message: 'Board not found or access denied.'
        });
        session.close(4003, 'Forbidden');
        return;
      }

      if (catchup.kind === 'replay') {
        session.send({
          type: 'replay',
          ops: catchup.ops,
          seq: catchup.seq
        });
      } else {
        session.send({
          type: 'snapshot',
          state: catchup.state,
          seq: catchup.seq
        });
      }

      rooms.finishHello(msg.boardId, session, catchup.seq);
    } catch (err) {
      rooms.leave(session);
      throw err;
    }
  }

  async function handleOp(
    session: SocketSession,
    msg: Extract<ClientMessage, { type: 'op' }>
  ): Promise<void> {
    const boardId = session.boardId;
    if (!boardId) {
      session.send({
        type: 'error',
        code: 'HELLO_REQUIRED',
        message: 'Send hello before submitting operations.'
      });
      return;
    }

    if (isOpRateLimited(session, now())) {
      session.send({
        type: 'error',
        code: 'RATE_LIMITED',
        message: 'Rate limit exceeded for operations.'
      });
      return;
    }

    rooms.beginCommit(boardId);
    try {
      const result = await opEngine.applyClientOp({
        boardId,
        actorId: session.userId,
        opId: msg.opId,
        op: msg.op
      });

      if (result.kind === 'rejected') {
        session.send({
          type: 'reject',
          opId: result.opId,
          code: result.code,
          message: result.message,
          ...(result.latest ? { latest: result.latest } : {})
        });
        return;
      }

      const serverOpMsg: ServerOpMessage = {
        type: 'op',
        seq: result.seq,
        opId: result.opId,
        actorId: result.actorId,
        op: result.op,
        createdAt: result.createdAt
      };

      if (result.duplicate) {
        session.send(serverOpMsg);
      } else {
        rooms.publishCommittedOp(boardId, serverOpMsg);
      }
    } finally {
      rooms.endCommit(boardId);
    }
  }

  async function handleRawMessage(session: SocketSession, data: RawData): Promise<void> {
    session.lastSeenAtMs = now();

    if (rawDataByteLength(data) > maxMessageBytes) {
      session.send({
        type: 'error',
        code: 'MESSAGE_TOO_LARGE',
        message: `Message exceeds ${maxMessageBytes} byte limit.`
      });
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawDataToUtf8(data));
    } catch {
      session.send({
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: 'Malformed JSON payload.'
      });
      return;
    }

    const parsedMessage = clientMessageSchema.safeParse(parsedJson);
    if (!parsedMessage.success) {
      const detail = parsedMessage.error.issues
        .map((issue) => `${issue.path.join('.') || 'message'}: ${issue.message}`)
        .join('; ');
      session.send({
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: detail || 'Invalid message payload.'
      });
      return;
    }

    const msg = parsedMessage.data;
    switch (msg.type) {
      case 'ping':
        session.send({ type: 'pong' });
        return;
      case 'hello':
        await handleHello(session, msg);
        return;
      case 'op':
        await handleOp(session, msg);
        return;
      case 'presence':
        if (!session.boardId) {
          session.send({
            type: 'error',
            code: 'HELLO_REQUIRED',
            message: 'Send hello before sending presence.'
          });
          return;
        }
        options.onPresenceMessage?.(session, msg);
        return;
    }
  }

  function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const parsedUrl = new URL(req.url ?? '/', 'http://localhost');
    if (parsedUrl.pathname !== '/ws') {
      rejectUpgrade(socket, '404 Not Found');
      return;
    }

    const ticket = parsedUrl.searchParams.get('ticket');
    if (!ticket) {
      rejectUpgrade(socket, '401 Unauthorized');
      return;
    }

    const consumed = options.wsTicketStore.consume(ticket);
    if (!consumed) {
      rejectUpgrade(socket, '401 Unauthorized');
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const session: SocketSession = {
        id: randomUUID(),
        userId: consumed.userId,
        boardId: null,
        loadingHello: false,
        bufferedWhileHello: [],
        ws,
        lastSeenAtMs: now(),
        opTimestampsMs: [],
        send(message: ServerMessage) {
          sendJson(ws, message);
        },
        close(code?: number, reason?: string) {
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close(code, reason);
          }
        }
      };

      allSessions.add(session);

      let processingQueue: Promise<void> = Promise.resolve();

      ws.on('message', (data) => {
        processingQueue = processingQueue
          .then(() => handleRawMessage(session, data))
          .catch((err: unknown) => {
            options.logger.error('ws_message_error', {
              sessionId: session.id,
              userId: session.userId,
              boardId: session.boardId,
              error: err
            });
            session.send({
              type: 'error',
              code: 'INTERNAL_ERROR',
              message: 'Internal server error.'
            });
          });
      });

      ws.on('pong', () => {
        session.lastSeenAtMs = now();
      });

      ws.on('close', () => {
        const leftBoardId = session.boardId;
        allSessions.delete(session);
        rooms.leave(session);
        if (leftBoardId) {
          options.onSessionLeave?.(session, leftBoardId);
        }
      });

      ws.on('error', (err) => {
        options.logger.warn('ws_socket_error', {
          sessionId: session.id,
          error: err
        });
      });
    });
  }

  options.server.on('upgrade', handleUpgrade);

  const heartbeatTimer = setInterval(() => {
    const cutoffMs = now() - heartbeatTimeoutMs;
    for (const session of allSessions) {
      if (session.lastSeenAtMs <= cutoffMs) {
        const leftBoardId = session.boardId;
        allSessions.delete(session);
        rooms.leave(session);
        if (leftBoardId) {
          options.onSessionLeave?.(session, leftBoardId);
        }
        session.ws.terminate();
      }
    }
  }, heartbeatCheckIntervalMs);
  heartbeatTimer.unref();

  return {
    rooms,

    notifyMemberRoleChanged(boardId: string, userId: string, role: BoardRole): void {
      rooms.notifyMemberRoleChanged(boardId, userId, role);
    },

    notifyMemberRemoved(boardId: string, userId: string): void {
      rooms.notifyMemberRemoved(boardId, userId);
    },

    async close(): Promise<void> {
      clearInterval(heartbeatTimer);
      options.server.off('upgrade', handleUpgrade);
      for (const session of allSessions) {
        rooms.leave(session);
        session.ws.terminate();
      }
      allSessions.clear();
      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
    }
  };
}
