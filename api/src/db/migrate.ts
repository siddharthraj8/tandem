import { readdir, readFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type postgres from 'postgres';
import { loadEnv } from '../config/env.js';
import { createLogger } from '../lib/logger.js';
import { createDbClient, type DbClient } from './client.js';

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

const DEFAULT_MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), 'migrations');

export async function runMigrations(
  sql: DbClient,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR
): Promise<MigrationResult> {
  await sql`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `;

  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const migrationFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'));

  const existingRows = await sql<{ name: string }[]>`
    SELECT name FROM schema_migrations
  `;
  const alreadyApplied = new Set(existingRows.map((row) => row.name));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const filename of migrationFiles) {
    if (alreadyApplied.has(filename)) {
      skipped.push(filename);
      continue;
    }

    const migrationPath = join(migrationsDir, filename);
    const migrationSql = await readFile(migrationPath, 'utf8');

    await sql.begin(async (tx) => {
      const txSql = tx as unknown as postgres.Sql;
      await txSql.unsafe(migrationSql);
      await txSql`
        INSERT INTO schema_migrations (name)
        VALUES (${filename})
      `;
    });

    applied.push(filename);
  }

  return { applied, skipped };
}

function isExecutedDirectly(): boolean {
  const entryPath = process.argv[1];
  if (!entryPath) {
    return false;
  }
  try {
    return realpathSync(entryPath) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

async function runCli(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger({ level: env.LOG_LEVEL });
  const sql = createDbClient(env.DATABASE_URL);
  try {
    const result = await runMigrations(sql);
    logger.info('migrations_complete', {
      applied: result.applied,
      skippedCount: result.skipped.length
    });
  } finally {
    await sql.end();
  }
}

if (isExecutedDirectly()) {
  runCli().catch((err: unknown) => {
    process.stderr.write(
      `${JSON.stringify({ level: 'error', event: 'migration_failed', error: String(err) })}\n`
    );
    process.exit(1);
  });
}
