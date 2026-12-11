import { randomUUID } from 'node:crypto';
import {
  activityResponseSchema,
  authResponseSchema,
  boardSnapshotResponseSchema,
  createInviteResponseSchema
} from '@tandem/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDbClient, type DbClient } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { createLogger } from '../src/lib/logger.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://tandem:tandem@localhost:5433/tandem_test';
const TEST_JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-chars';

describe('board state and activity endpoints', () => {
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

  async function registerUser(
    app: ReturnType<typeof createApp>,
    email: string,
    displayName: string
  ) {
    const res = await request(app).post('/auth/register').send({
      email,
      password: 'correct-horse-battery-99',
      displayName
    });
    expect(res.status).toBe(201);
    return authResponseSchema.parse(res.body);
  }

  it('returns normalized ordered board state and seq to members and 404 to non-members', async () => {
    const app = createApp({
      sql,
      logger: createLogger({ level: 'silent' }),
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET
    });

    const owner = await registerUser(app, 'owner@tandem.dev', 'Sid');
    const editor = await registerUser(app, 'editor@tandem.dev', 'Maya');
    const outsider = await registerUser(app, 'outsider@tandem.dev', 'Zoe');

    const createRes = await request(app)
      .post('/boards')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Sprint board' });
    const boardId = createRes.body.board.id as string;

    const invRes = await request(app)
      .post(`/boards/${boardId}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'editor' });
    const inv = createInviteResponseSchema.parse(invRes.body);
    await request(app)
      .post(`/invites/${inv.token}/accept`)
      .set('Authorization', `Bearer ${editor.token}`);

    const colToDo = '10000000-0000-4000-8000-000000000001';
    const colReview = '20000000-0000-4000-8000-000000000002';
    const colDeleted = '30000000-0000-4000-8000-000000000003';

    await sql`
      INSERT INTO columns (id, board_id, title, position, deleted_at)
      VALUES
        (${colToDo}, ${boardId}, 'To do', 'Z0', NULL),
        (${colReview}, ${boardId}, 'Review', 'a0', NULL),
        (${colDeleted}, ${boardId}, 'Old', 'a1', now())
    `;

    const cardA = '10000000-0000-4000-8000-000000000010';
    const cardB = '20000000-0000-4000-8000-000000000020';
    const cardC = '30000000-0000-4000-8000-000000000030';
    const cardDeleted = '40000000-0000-4000-8000-000000000040';

    await sql`
      INSERT INTO cards (id, board_id, column_id, title, description, position, desc_version, created_by, deleted_at)
      VALUES
        (${cardB}, ${boardId}, ${colToDo}, 'Tie second', '', 'a0', 0, ${owner.user.id}, NULL),
        (${cardA}, ${boardId}, ${colToDo}, 'Tie first', '', 'a0', 0, ${owner.user.id}, NULL),
        (${cardC}, ${boardId}, ${colToDo}, 'Uppercase first', '', 'Z0', 0, ${owner.user.id}, NULL),
        (${cardDeleted}, ${boardId}, ${colToDo}, 'Deleted', '', 'a1', 0, ${owner.user.id}, now())
    `;

    await sql`UPDATE boards SET seq = 2 WHERE id = ${boardId}`;
    await sql`
      INSERT INTO ops (board_id, seq, op_id, actor_id, type, payload)
      VALUES
        (${boardId}, 1, ${randomUUID()}, ${owner.user.id}, 'card.create', ${sql.json({
          cardId: cardA,
          columnId: colToDo,
          columnTitle: 'To do',
          title: 'Tie first',
          description: '',
          position: 'a0',
          descVersion: 0
        })}),
        (${boardId}, 2, ${randomUUID()}, ${editor.user.id}, 'card.update', ${sql.json({
          cardId: cardA,
          columnId: colToDo,
          titleSnapshot: 'Tie first',
          title: 'Tie first',
          descVersion: 0
        })})
    `;

    const unauthRes = await request(app).get(`/boards/${boardId}`);
    expect(unauthRes.status).toBe(401);

    const outsiderRes = await request(app)
      .get(`/boards/${boardId}`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outsiderRes.status).toBe(404);

    const memberRes = await request(app)
      .get(`/boards/${boardId}`)
      .set('Authorization', `Bearer ${editor.token}`);
    expect(memberRes.status).toBe(200);

    const parsed = boardSnapshotResponseSchema.parse(memberRes.body);
    expect(parsed.seq).toBe(2);
    expect(parsed.state.board.seq).toBe(2);
    expect(parsed.state.columnOrder).toEqual([colToDo, colReview]);
    expect(parsed.state.columnsById[colDeleted]).toBeUndefined();
    expect(parsed.state.cardOrderByColumn[colToDo]).toEqual([cardC, cardA, cardB]);
    expect(parsed.state.cardOrderByColumn[colReview]).toEqual([]);
    expect(parsed.state.cardsById[cardDeleted]).toBeUndefined();
    expect(parsed.state.cardsById[cardA]?.updatedBy).toBe(editor.user.id);
    expect(parsed.state.cardsById[cardB]?.updatedBy).toBe(owner.user.id);
  });

  it('returns paginated board activity ordered newest first including former members', async () => {
    const app = createApp({
      sql,
      logger: createLogger({ level: 'silent' }),
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET
    });

    const owner = await registerUser(app, 'owner@tandem.dev', 'Sid');
    const editor = await registerUser(app, 'editor@tandem.dev', 'Maya');
    const outsider = await registerUser(app, 'outsider@tandem.dev', 'Zoe');

    const createRes = await request(app)
      .post('/boards')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Activity board' });
    const boardId = createRes.body.board.id as string;

    const invRes = await request(app)
      .post(`/boards/${boardId}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'editor' });
    const inv = createInviteResponseSchema.parse(invRes.body);
    await request(app)
      .post(`/invites/${inv.token}/accept`)
      .set('Authorization', `Bearer ${editor.token}`);

    const colId = randomUUID();
    const cardId = randomUUID();
    await sql`UPDATE boards SET seq = 3 WHERE id = ${boardId}`;
    await sql`
      INSERT INTO ops (board_id, seq, op_id, actor_id, type, payload)
      VALUES
        (${boardId}, 1, ${randomUUID()}, ${owner.user.id}, 'column.create', ${sql.json({
          columnId: colId,
          title: 'To do',
          position: 'a0'
        })}),
        (${boardId}, 2, ${randomUUID()}, ${editor.user.id}, 'card.create', ${sql.json({
          cardId,
          columnId: colId,
          columnTitle: 'To do',
          title: 'Interview 3 users',
          description: '',
          position: 'a0',
          descVersion: 0
        })}),
        (${boardId}, 3, ${randomUUID()}, ${editor.user.id}, 'card.update', ${sql.json({
          cardId,
          columnId: colId,
          titleSnapshot: 'Interview 3 users',
          description: 'Booked 2 calls',
          descVersion: 1
        })})
    `;

    await request(app)
      .delete(`/boards/${boardId}/members/${editor.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`);

    const outsiderRes = await request(app)
      .get(`/boards/${boardId}/activity`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outsiderRes.status).toBe(404);

    const page1Res = await request(app)
      .get(`/boards/${boardId}/activity?limit=2`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(page1Res.status).toBe(200);
    const page1 = activityResponseSchema.parse(page1Res.body);
    expect(page1.items.map((item) => item.seq)).toEqual([3, 2]);
    expect(page1.items[0]?.actorDisplayName).toBe('Maya');
    expect(page1.items[0]?.actorMarkerIndex).toBeNull();
    expect(page1.nextBeforeSeq).toBe(2);

    const page2Res = await request(app)
      .get(`/boards/${boardId}/activity?limit=2&beforeSeq=${page1.nextBeforeSeq}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(page2Res.status).toBe(200);
    const page2 = activityResponseSchema.parse(page2Res.body);
    expect(page2.items.map((item) => item.seq)).toEqual([1]);
    expect(page2.items[0]?.actorDisplayName).toBe('Sid');
    expect(page2.items[0]?.actorMarkerIndex).toBe(0);
    expect(page2.nextBeforeSeq).toBeNull();
  });
});
