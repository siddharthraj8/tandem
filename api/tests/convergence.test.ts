import { randomUUID } from 'node:crypto';
import {
  authResponseSchema,
  committedOpSchema,
  createInviteResponseSchema,
  replayCommittedOps,
  serverMessageSchema,
  type CommittedOpEnvelope,
  type ServerMessage
} from '@tandem/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDbClient, type DbClient } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { loadBoardSnapshot } from '../src/services/boards/stateService.js';
import {
  ConvergingWsClient,
  runConvergenceSeed,
  startHarness,
  stopHarness
} from './helpers/convergenceRunner.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://tandem:tandem@localhost:5433/tandem_test';

describe('convergence and distributed protocol guarantees', () => {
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

  async function setupTwoClients() {
    const harness = await startHarness(sql);

    const regA = authResponseSchema.parse(
      (
        await request(harness.baseHttpUrl).post('/auth/register').send({
          email: 'a@tandem.dev',
          password: 'correct-horse-battery-99',
          displayName: 'Sid'
        })
      ).body
    );
    const regB = authResponseSchema.parse(
      (
        await request(harness.baseHttpUrl).post('/auth/register').send({
          email: 'b@tandem.dev',
          password: 'correct-horse-battery-99',
          displayName: 'Maya'
        })
      ).body
    );

    const boardId = (
      await request(harness.baseHttpUrl)
        .post('/boards')
        .set('Authorization', `Bearer ${regA.token}`)
        .send({ title: 'Collision board' })
    ).body.board.id as string;

    const invite = createInviteResponseSchema.parse(
      (
        await request(harness.baseHttpUrl)
          .post(`/boards/${boardId}/invites`)
          .set('Authorization', `Bearer ${regA.token}`)
          .send({ role: 'editor' })
      ).body
    );
    await request(harness.baseHttpUrl)
      .post(`/invites/${invite.token}/accept`)
      .set('Authorization', `Bearer ${regB.token}`);

    const clientA = await ConvergingWsClient.create(
      regA.user.id,
      regA.token,
      boardId,
      harness.baseHttpUrl,
      harness.baseWsUrl
    );
    const clientB = await ConvergingWsClient.create(
      regB.user.id,
      regB.token,
      boardId,
      harness.baseHttpUrl,
      harness.baseWsUrl
    );

    return { harness, boardId, regA, regB, clientA, clientB };
  }

  it('converges when two clients move the same card at once and handles stale description conflict', async () => {
    const { harness, boardId, regA, clientA, clientB } = await setupTwoClients();

    try {
      const col1 = randomUUID();
      const col2 = randomUUID();
      const col3 = randomUUID();
      const cardId = randomUUID();

      clientA.sendOp({ type: 'column.create', columnId: col1, title: 'To do' });
      clientA.sendOp({ type: 'column.create', columnId: col2, title: 'In progress' });
      clientA.sendOp({ type: 'column.create', columnId: col3, title: 'Review' });
      clientA.sendOp({
        type: 'card.create',
        cardId,
        columnId: col1,
        title: 'Fix Safari login',
        description: ''
      });

      await Promise.all([clientA.waitUntilSettled(4), clientB.waitUntilSettled(4)]);

      clientA.sendOp({ type: 'card.move', cardId, toColumnId: col2, afterCardId: null });
      clientB.sendOp({ type: 'card.move', cardId, toColumnId: col3, afterCardId: null });

      await Promise.all([clientA.waitUntilSettled(6), clientB.waitUntilSettled(6)]);

      const snapshotAfterMoves = await loadBoardSnapshot(sql, boardId, regA.user.id);
      expect(clientA.confirmed).toEqual(snapshotAfterMoves.state);
      expect(clientB.confirmed).toEqual(snapshotAfterMoves.state);

      const clientBRejects: ServerMessage[] = [];
      const clientARejects: ServerMessage[] = [];
      clientB.ws?.on('message', (data) => {
        const msg = serverMessageSchema.parse(JSON.parse(data.toString('utf8')));
        if (msg.type === 'reject') {
          clientBRejects.push(msg);
        }
      });
      clientA.ws?.on('message', (data) => {
        const msg = serverMessageSchema.parse(JSON.parse(data.toString('utf8')));
        if (msg.type === 'reject') {
          clientARejects.push(msg);
        }
      });

      clientA.sendOp({
        type: 'card.update',
        cardId,
        description: 'Version from Sid',
        baseDescVersion: 0
      });
      clientB.sendOp({
        type: 'card.update',
        cardId,
        description: 'Version from Maya',
        baseDescVersion: 0
      });

      await new Promise((resolve) => setTimeout(resolve, 150));
      await Promise.all([clientA.waitUntilSettled(7), clientB.waitUntilSettled(7)]);

      const allRejects = [...clientARejects, ...clientBRejects];
      expect(allRejects).toHaveLength(1);
      expect(allRejects[0]).toMatchObject({
        type: 'reject',
        code: 'CONFLICT',
        latest: { descVersion: 1 }
      });

      const snapshotAfterEdit = await loadBoardSnapshot(sql, boardId, regA.user.id);
      expect(clientA.confirmed).toEqual(snapshotAfterEdit.state);
      expect(clientB.confirmed).toEqual(snapshotAfterEdit.state);
    } finally {
      await Promise.all([clientA.disconnect(), clientB.disconnect()]);
      await stopHarness(harness);
    }
  });

  it('catches up via replay on reconnect and applies resent unacknowledged ops once', async () => {
    const { harness, boardId, regA, clientA, clientB } = await setupTwoClients();

    try {
      const initialEmpty = structuredClone(clientA.confirmed);
      const colId = randomUUID();
      clientA.sendOp({ type: 'column.create', columnId: colId, title: 'To do' });
      await Promise.all([clientA.waitUntilSettled(1), clientB.waitUntilSettled(1)]);

      await clientB.disconnect();

      for (let i = 0; i < 5; i += 1) {
        clientA.sendOp({
          type: 'card.create',
          cardId: randomUUID(),
          columnId: colId,
          title: `Missed ${i}`,
          description: ''
        });
      }
      await clientA.waitUntilSettled(6);

      const offlineCardId = randomUUID();
      const offlineOpId = clientB.sendOp({
        type: 'card.create',
        cardId: offlineCardId,
        columnId: colId,
        title: 'Offline card',
        description: ''
      });

      clientA.sendOp({
        type: 'card.create',
        cardId: randomUUID(),
        columnId: colId,
        title: 'Concurrent during reconnect',
        description: ''
      });
      await clientB.reconnect();

      await Promise.all([clientA.waitUntilSettled(8), clientB.waitUntilSettled(8)]);

      clientB.resendOp(offlineOpId, {
        type: 'card.create',
        cardId: offlineCardId,
        columnId: colId,
        title: 'Offline card',
        description: ''
      });
      await new Promise((resolve) => setTimeout(resolve, 100));

      const snapshot = await loadBoardSnapshot(sql, boardId, regA.user.id);
      expect(snapshot.seq).toBe(8);
      expect(clientA.confirmed).toEqual(snapshot.state);
      expect(clientB.confirmed).toEqual(snapshot.state);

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
      const envelopes: CommittedOpEnvelope[] = opRows.map((row) => ({
        seq: Number(row.seq),
        opId: row.op_id,
        actorId: row.actor_id,
        createdAt: row.created_at.toISOString(),
        op: committedOpSchema.parse({
          ...(typeof row.payload === 'string'
            ? (JSON.parse(row.payload) as Record<string, unknown>)
            : (row.payload as Record<string, unknown>)),
          type: row.type
        })
      }));
      expect(replayCommittedOps(initialEmpty, envelopes)).toEqual(snapshot.state);
    } finally {
      await Promise.all([clientA.disconnect(), clientB.disconnect()]);
      await stopHarness(harness);
    }
  });

  it('converges across 5 real WebSocket clients over seeded fuzz runs of 300 ops', async () => {
    for (const seed of [1, 2, 3]) {
      const summary = await runConvergenceSeed(sql, seed, 300);
      expect(summary.totalOpsSent).toBeGreaterThanOrEqual(300);
      expect(summary.finalSeq).toBeGreaterThan(0);
    }
  }, 30_000);
});
