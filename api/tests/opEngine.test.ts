import { randomUUID } from 'node:crypto';
import {
  authResponseSchema,
  committedOpSchema,
  createInviteResponseSchema,
  MAX_CARDS_PER_COLUMN,
  MAX_COLUMNS_PER_BOARD,
  replayCommittedOps,
  type BoardState,
  type CommittedOpEnvelope
} from '@tandem/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDbClient, type DbClient } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { createLogger } from '../src/lib/logger.js';
import { loadBoardSnapshot } from '../src/services/boards/stateService.js';
import { createOpEngine } from '../src/services/ops/opEngine.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://tandem:tandem@localhost:5433/tandem_test';
const TEST_JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-chars';

describe('opEngine', () => {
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

  async function setupBoardWithUsers() {
    const app = createApp({
      sql,
      logger: createLogger({ level: 'silent' }),
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET
    });

    async function register(email: string, displayName: string) {
      const res = await request(app).post('/auth/register').send({
        email,
        password: 'correct-horse-battery-99',
        displayName
      });
      return authResponseSchema.parse(res.body);
    }

    const owner = await register('owner@tandem.dev', 'Sid');
    const editor = await register('editor@tandem.dev', 'Maya');
    const viewer = await register('viewer@tandem.dev', 'Noah');
    const outsider = await register('outsider@tandem.dev', 'Zoe');

    const boardRes = await request(app)
      .post('/boards')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Sprint board' });
    const boardId = boardRes.body.board.id as string;

    const editorInvRes = await request(app)
      .post(`/boards/${boardId}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'editor' });
    const editorInv = createInviteResponseSchema.parse(editorInvRes.body);
    await request(app)
      .post(`/invites/${editorInv.token}/accept`)
      .set('Authorization', `Bearer ${editor.token}`);

    const viewerInvRes = await request(app)
      .post(`/boards/${boardId}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'viewer' });
    const viewerInv = createInviteResponseSchema.parse(viewerInvRes.body);
    await request(app)
      .post(`/invites/${viewerInv.token}/accept`)
      .set('Authorization', `Bearer ${viewer.token}`);

    return {
      boardId,
      owner: owner.user,
      editor: editor.user,
      viewer: viewer.user,
      outsider: outsider.user
    };
  }

  it('applies all 8 op types and guarantees replay of ops equals DB state', async () => {
    const { boardId, owner, editor } = await setupBoardWithUsers();
    const engine = createOpEngine(sql);
    const initialSnapshot = await loadBoardSnapshot(sql, boardId, owner.id);
    const emptyState: BoardState = initialSnapshot.state;

    const colTodo = randomUUID();
    const colProgress = randomUUID();
    const colReview = randomUUID();
    const card1 = randomUUID();
    const card2 = randomUUID();
    const card3 = randomUUID();

    const opsSequence = [
      {
        actorId: owner.id,
        op: { type: 'column.create', columnId: colTodo, title: 'To do' }
      },
      {
        actorId: owner.id,
        op: { type: 'column.create', columnId: colProgress, title: 'In progress', afterColumnId: colTodo }
      },
      {
        actorId: editor.id,
        op: { type: 'column.create', columnId: colReview, title: 'Review', afterColumnId: null }
      },
      {
        actorId: editor.id,
        op: { type: 'column.move', columnId: colReview, afterColumnId: colProgress }
      },
      {
        actorId: owner.id,
        op: { type: 'column.rename', columnId: colTodo, title: 'Backlog' }
      },
      {
        actorId: owner.id,
        op: { type: 'card.create', cardId: card1, columnId: colTodo, title: 'Draft pricing page' }
      },
      {
        actorId: editor.id,
        op: {
          type: 'card.create',
          cardId: card2,
          columnId: colTodo,
          title: 'Fix login redirect on Safari',
          description: 'Occurs after OAuth callback',
          afterCardId: null
        }
      },
      {
        actorId: owner.id,
        op: {
          type: 'card.create',
          cardId: card3,
          columnId: colTodo,
          title: 'Interview 3 users',
          afterCardId: card2
        }
      },
      {
        actorId: editor.id,
        op: {
          type: 'card.update',
          cardId: card2,
          title: 'Fix login redirect on Safari iOS',
          description: 'Occurs on iOS 18',
          baseDescVersion: 0
        }
      },
      {
        actorId: owner.id,
        op: {
          type: 'card.move',
          cardId: card2,
          toColumnId: colReview,
          afterCardId: null
        }
      },
      {
        actorId: editor.id,
        op: {
          type: 'card.move',
          cardId: card1,
          toColumnId: colReview,
          afterCardId: '99999999-9999-4999-8999-999999999999'
        }
      },
      {
        actorId: owner.id,
        op: { type: 'card.delete', cardId: card3 }
      },
      {
        actorId: owner.id,
        op: { type: 'column.delete', columnId: colTodo }
      }
    ];

    for (const step of opsSequence) {
      const result = await engine.applyClientOp({
        boardId,
        actorId: step.actorId,
        opId: randomUUID(),
        op: step.op
      });
      expect(result.kind).toBe('applied');
    }

    const dbSnapshot = await loadBoardSnapshot(sql, boardId, owner.id);
    expect(dbSnapshot.seq).toBe(opsSequence.length);
    expect(dbSnapshot.state.columnOrder).toEqual([colProgress, colReview]);
    expect(dbSnapshot.state.cardOrderByColumn[colReview]).toEqual([card2, card1]);
    expect(dbSnapshot.state.cardsById[card2]?.descVersion).toBe(1);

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

    const replayed = replayCommittedOps(emptyState, envelopes);
    expect(replayed).toEqual(dbSnapshot.state);
  });

  it('enforces idempotency when the same opId is sent 10 times in parallel', async () => {
    const { boardId, owner } = await setupBoardWithUsers();
    const engine = createOpEngine(sql);
    const colId = randomUUID();

    await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: { type: 'column.create', columnId: colId, title: 'To do' }
    });

    const sharedOpId = randomUUID();
    const cardId = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        engine.applyClientOp({
          boardId,
          actorId: owner.id,
          opId: sharedOpId,
          op: {
            type: 'card.create',
            cardId,
            columnId: colId,
            title: 'Idempotent card'
          }
        })
      )
    );

    const applied = results.filter((r) => r.kind === 'applied');
    expect(applied).toHaveLength(10);
    expect(applied.filter((r) => !r.duplicate)).toHaveLength(1);
    expect(applied.filter((r) => r.duplicate)).toHaveLength(9);

    const seqs = new Set(applied.map((r) => r.seq));
    expect(seqs).toEqual(new Set([2]));

    const opsCount = await sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM ops WHERE board_id = ${boardId}
    `;
    expect(opsCount[0]?.count).toBe(2);
  });

  it('produces gapless strictly increasing seq across 100 concurrent ops on one board', async () => {
    const { boardId, owner, editor } = await setupBoardWithUsers();
    const engine = createOpEngine(sql);
    const colId = randomUUID();

    const colRes = await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: { type: 'column.create', columnId: colId, title: 'Concurrent' }
    });
    expect(colRes.kind).toBe('applied');

    const results = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        engine.applyClientOp({
          boardId,
          actorId: i % 2 === 0 ? owner.id : editor.id,
          opId: randomUUID(),
          op: {
            type: 'card.create',
            cardId: randomUUID(),
            columnId: colId,
            title: `Card ${i}`,
            afterCardId: null
          }
        })
      )
    );

    expect(results.every((r) => r.kind === 'applied')).toBe(true);
    const seqs = results
      .filter((r) => r.kind === 'applied')
      .map((r) => r.seq)
      .sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: 100 }, (_, i) => i + 2));

    const boardRow = await sql<{ seq: string | number }[]>`
      SELECT seq FROM boards WHERE id = ${boardId}
    `;
    expect(Number(boardRow[0]?.seq)).toBe(101);

    const snapshot = await loadBoardSnapshot(sql, boardId, owner.id);
    expect(snapshot.state.cardOrderByColumn[colId]).toHaveLength(100);
  });

  it('handles permissions, conflicts, deleted targets, column non-empty, limits, and move row isolation', async () => {
    const { boardId, owner, editor, viewer, outsider } = await setupBoardWithUsers();
    const engine = createOpEngine(sql);
    const col1 = randomUUID();
    const col2 = randomUUID();
    const card1 = randomUUID();
    const card2 = randomUUID();

    await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: { type: 'column.create', columnId: col1, title: 'To do' }
    });
    await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: { type: 'column.create', columnId: col2, title: 'Done' }
    });
    await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: { type: 'card.create', cardId: card1, columnId: col1, title: 'Fix login' }
    });
    await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: { type: 'card.create', cardId: card2, columnId: col1, title: 'Stay put' }
    });

    const viewerRes = await engine.applyClientOp({
      boardId,
      actorId: viewer.id,
      opId: randomUUID(),
      op: { type: 'card.delete', cardId: card1 }
    });
    expect(viewerRes).toMatchObject({ kind: 'rejected', code: 'FORBIDDEN' });

    const outsiderRes = await engine.applyClientOp({
      boardId,
      actorId: outsider.id,
      opId: randomUUID(),
      op: { type: 'card.delete', cardId: card1 }
    });
    expect(outsiderRes).toMatchObject({ kind: 'rejected', code: 'FORBIDDEN' });

    const nonEmptyDelete = await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: { type: 'column.delete', columnId: col1 }
    });
    expect(nonEmptyDelete).toMatchObject({ kind: 'rejected', code: 'COLUMN_NOT_EMPTY' });

    const descEdit1 = await engine.applyClientOp({
      boardId,
      actorId: editor.id,
      opId: randomUUID(),
      op: {
        type: 'card.update',
        cardId: card1,
        description: 'Maya edit',
        baseDescVersion: 0
      }
    });
    expect(descEdit1.kind).toBe('applied');

    const staleEdit = await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: {
        type: 'card.update',
        cardId: card1,
        description: 'Sid stale edit',
        baseDescVersion: 0
      }
    });
    expect(staleEdit).toMatchObject({
      kind: 'rejected',
      code: 'CONFLICT',
      latest: { description: 'Maya edit', descVersion: 1 }
    });
    if (staleEdit.kind === 'rejected') {
      expect(staleEdit.message).toContain('Maya');
    }

    const beforeCard2 = await sql<{ position: string; updated_at: Date }[]>`
      SELECT position, updated_at FROM cards WHERE id = ${card2}
    `;
    const moveCard1 = await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: { type: 'card.move', cardId: card1, toColumnId: col2, afterCardId: null }
    });
    expect(moveCard1.kind).toBe('applied');

    const afterCard2 = await sql<{ position: string; updated_at: Date }[]>`
      SELECT position, updated_at FROM cards WHERE id = ${card2}
    `;
    expect(afterCard2[0]).toEqual(beforeCard2[0]);

    await engine.applyClientOp({
      boardId,
      actorId: editor.id,
      opId: randomUUID(),
      op: { type: 'card.delete', cardId: card1 }
    });

    const moveDeleted = await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: { type: 'card.move', cardId: card1, toColumnId: col1, afterCardId: null }
    });
    expect(moveDeleted).toMatchObject({
      kind: 'rejected',
      code: 'NOT_FOUND',
      message: "Couldn't move 'Fix login'. Maya deleted it."
    });

    const boardSeqAfterRejects = await sql<{ seq: string | number }[]>`
      SELECT seq FROM boards WHERE id = ${boardId}
    `;
    expect(Number(boardSeqAfterRejects[0]?.seq)).toBe(7);

    for (let i = 2; i < MAX_COLUMNS_PER_BOARD; i += 1) {
      const res = await engine.applyClientOp({
        boardId,
        actorId: owner.id,
        opId: randomUUID(),
        op: { type: 'column.create', columnId: randomUUID(), title: `Col ${i}` }
      });
      expect(res.kind).toBe('applied');
    }
    const overColLimit = await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: { type: 'column.create', columnId: randomUUID(), title: 'Col 13' }
    });
    expect(overColLimit).toMatchObject({ kind: 'rejected', code: 'LIMIT_EXCEEDED' });

    const existingColCards = Array.from({ length: MAX_CARDS_PER_COLUMN }, (_, i) => ({
      id: randomUUID(),
      position: `m${String(i).padStart(4, '0')}`
    }));
    for (const c of existingColCards) {
      await sql`
        INSERT INTO cards (id, board_id, column_id, title, position, created_by)
        VALUES (${c.id}, ${boardId}, ${col2}, 'Bulk card', ${c.position}, ${owner.id})
      `;
    }
    const overCardPerCol = await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: { type: 'card.create', cardId: randomUUID(), columnId: col2, title: 'Card 501' }
    });
    expect(overCardPerCol).toMatchObject({ kind: 'rejected', code: 'LIMIT_EXCEEDED' });
  });

  it('keeps replay equal to DB state even when rebalancing triggers during ops', async () => {
    const { boardId, owner } = await setupBoardWithUsers();
    const engine = createOpEngine(sql);
    const emptyState = (await loadBoardSnapshot(sql, boardId, owner.id)).state;

    const colId = randomUUID();
    const firstCard = randomUUID();
    const lastCard = randomUUID();

    await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: { type: 'column.create', columnId: colId, title: 'Rebalance' }
    });
    await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: { type: 'card.create', cardId: firstCard, columnId: colId, title: 'Anchor start' }
    });
    await engine.applyClientOp({
      boardId,
      actorId: owner.id,
      opId: randomUUID(),
      op: {
        type: 'card.create',
        cardId: lastCard,
        columnId: colId,
        title: 'Anchor end',
        afterCardId: firstCard
      }
    });

    for (let i = 0; i < 70; i += 1) {
      const res = await engine.applyClientOp({
        boardId,
        actorId: owner.id,
        opId: randomUUID(),
        op: {
          type: 'card.create',
          cardId: randomUUID(),
          columnId: colId,
          title: `Insert ${i}`,
          afterCardId: firstCard
        }
      });
      expect(res.kind).toBe('applied');
    }

    const dbSnapshot = await loadBoardSnapshot(sql, boardId, owner.id);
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

    expect(replayCommittedOps(emptyState, envelopes)).toEqual(dbSnapshot.state);
  });
});
