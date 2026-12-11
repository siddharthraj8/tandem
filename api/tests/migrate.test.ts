import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDbClient, type DbClient } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://tandem:tandem@localhost:5433/tandem_test';

describe('runMigrations', () => {
  let sql: DbClient;
  let tempDir: string;

  beforeAll(async () => {
    sql = createDbClient(TEST_DB_URL);
    tempDir = await mkdtemp(join(tmpdir(), 'tandem-migrations-'));
  });

  afterAll(async () => {
    await sql.unsafe('DROP TABLE IF EXISTS migration_smoke_test_items');
    await sql.unsafe("DELETE FROM schema_migrations WHERE name LIKE '9999_%'").catch(() => {});
    await rm(tempDir, { recursive: true, force: true });
    await sql.end();
  });

  it('applies SQL migrations in order and skips already applied ones on rerun', async () => {
    await writeFile(
      join(tempDir, '9999_create_smoke_table.sql'),
      'CREATE TABLE migration_smoke_test_items (id int PRIMARY KEY, label text NOT NULL);',
      'utf8'
    );
    await writeFile(
      join(tempDir, '9999_insert_smoke_row.sql'),
      "INSERT INTO migration_smoke_test_items (id, label) VALUES (1, 'ok');",
      'utf8'
    );

    const firstRun = await runMigrations(sql, tempDir);
    expect(firstRun.applied).toEqual([
      '9999_create_smoke_table.sql',
      '9999_insert_smoke_row.sql'
    ]);

    const rows = await sql<{ id: number; label: string }[]>`
      SELECT id, label FROM migration_smoke_test_items
    `;
    expect(rows).toEqual([{ id: 1, label: 'ok' }]);

    const secondRun = await runMigrations(sql, tempDir);
    expect(secondRun.applied).toEqual([]);
    expect(secondRun.skipped).toEqual([
      '9999_create_smoke_table.sql',
      '9999_insert_smoke_row.sql'
    ]);
  });

  it('rolls back failed migration without recording it in schema_migrations', async () => {
    await writeFile(
      join(tempDir, '9999_bad_migration.sql'),
      'THIS IS NOT VALID SQL;',
      'utf8'
    );

    await expect(runMigrations(sql, tempDir)).rejects.toThrow();

    const recorded = await sql<{ name: string }[]>`
      SELECT name FROM schema_migrations WHERE name = '9999_bad_migration.sql'
    `;
    expect(recorded).toEqual([]);
  });
});
