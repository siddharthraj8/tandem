import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDbClient, type DbClient } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://tandem:tandem@localhost:5433/tandem_test';

describe('database schema and constraints', () => {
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

  async function seedUserAndBoard() {
    const userId = randomUUID();
    const secondUserId = randomUUID();
    const boardId = randomUUID();

    await sql`
      INSERT INTO users (id, email, password_hash, display_name)
      VALUES
        (${userId}, ${`${userId}@example.com`}, 'hash-1', 'Sid'),
        (${secondUserId}, ${`${secondUserId}@example.com`}, 'hash-2', 'Maya')
    `;
    await sql`
      INSERT INTO boards (id, owner_id, title)
      VALUES (${boardId}, ${userId}, 'Sprint board')
    `;
    await sql`
      INSERT INTO board_members (board_id, user_id, role, marker_index)
      VALUES (${boardId}, ${userId}, 'owner', 0)
    `;

    return { userId, secondUserId, boardId };
  }

  it('runs schema migrations twice cleanly and creates required indexes', async () => {
    const rerun = await runMigrations(sql);
    expect(rerun.applied).toEqual([]);
    expect(rerun.skipped).toContain('0001_schema.sql');

    const indexes = await sql<{ indexname: string }[]>`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname IN ('cards_board_column_idx', 'columns_board_idx', 'members_user_idx')
      ORDER BY indexname
    `;
    expect(indexes.map((row) => row.indexname)).toEqual([
      'cards_board_column_idx',
      'columns_board_idx',
      'members_user_idx'
    ]);
  });

  it('rejects invalid member roles, invite roles, and marker_index values', async () => {
    const { userId, secondUserId, boardId } = await seedUserAndBoard();

    await expect(
      sql`
        INSERT INTO board_members (board_id, user_id, role, marker_index)
        VALUES (${boardId}, ${secondUserId}, 'admin', 1)
      `
    ).rejects.toThrow();

    await expect(
      sql`
        INSERT INTO board_members (board_id, user_id, role, marker_index)
        VALUES (${boardId}, ${secondUserId}, 'editor', 0)
      `
    ).rejects.toThrow();

    await expect(
      sql`
        INSERT INTO board_members (board_id, user_id, role, marker_index)
        VALUES (${boardId}, ${secondUserId}, 'editor', 6)
      `
    ).rejects.toThrow();

    await expect(
      sql`
        INSERT INTO invites (board_id, token_hash, role, expires_at, created_by)
        VALUES (${boardId}, 'hash-owner-invite', 'owner', now() + interval '1 day', ${userId})
      `
    ).rejects.toThrow();
  });

  it('rejects duplicate op_id and duplicate seq on the same board', async () => {
    const { userId, boardId } = await seedUserAndBoard();
    const opId = randomUUID();

    await sql`
      INSERT INTO ops (board_id, seq, op_id, actor_id, type, payload)
      VALUES (${boardId}, 1, ${opId}, ${userId}, 'column.create', ${sql.json({ title: 'To do' })})
    `;

    await expect(
      sql`
        INSERT INTO ops (board_id, seq, op_id, actor_id, type, payload)
        VALUES (${boardId}, 2, ${opId}, ${userId}, 'column.create', ${sql.json({ title: 'To do' })})
      `
    ).rejects.toThrow();

    await expect(
      sql`
        INSERT INTO ops (board_id, seq, op_id, actor_id, type, payload)
        VALUES (${boardId}, 1, ${randomUUID()}, ${userId}, 'column.create', ${sql.json({ title: 'Other' })})
      `
    ).rejects.toThrow();
  });

  it('enforces invite usage checks, text bounds, and C collation on position', async () => {
    const { userId, boardId } = await seedUserAndBoard();

    await expect(
      sql`
        INSERT INTO invites (board_id, token_hash, role, expires_at, max_uses, uses, created_by)
        VALUES (${boardId}, 'hash-overused', 'editor', now() + interval '1 day', 2, 3, ${userId})
      `
    ).rejects.toThrow();

    await expect(
      sql`
        INSERT INTO users (email, password_hash, display_name)
        VALUES ('empty@example.com', 'hash', '')
      `
    ).rejects.toThrow();

    const colId = randomUUID();
    await sql`
      INSERT INTO columns (id, board_id, title, position)
      VALUES (${colId}, ${boardId}, 'To do', 'a0')
    `;

    const card1 = randomUUID();
    const card2 = randomUUID();
    await sql`
      INSERT INTO cards (id, board_id, column_id, title, position, created_by)
      VALUES
        (${card1}, ${boardId}, ${colId}, 'Lowercase key', 'a0', ${userId}),
        (${card2}, ${boardId}, ${colId}, 'Uppercase key', 'Z0', ${userId})
    `;

    const ordered = await sql<{ title: string; position: string }[]>`
      SELECT title, position
      FROM cards
      WHERE board_id = ${boardId} AND deleted_at IS NULL
      ORDER BY position, id
    `;
    expect(ordered).toEqual([
      { title: 'Uppercase key', position: 'Z0' },
      { title: 'Lowercase key', position: 'a0' }
    ]);
  });
});
