import { writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDbClient } from '../../src/db/client.js';
import { runMigrations } from '../../src/db/migrate.js';
import { runConvergenceSeed, type ConvergenceSeedSummary } from '../helpers/convergenceRunner.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://tandem:tandem@localhost:5433/tandem_test';
const TOTAL_SEEDS = Number(process.env.CONVERGENCE_SEEDS ?? 20);
const OPS_PER_SEED = Number(process.env.CONVERGENCE_OPS ?? 300);

async function main(): Promise<void> {
  const sql = createDbClient(TEST_DB_URL);
  await runMigrations(sql);

  const summaries: ConvergenceSeedSummary[] = [];
  const startedAt = Date.now();

  try {
    for (let seed = 1; seed <= TOTAL_SEEDS; seed += 1) {
      const summary = await runConvergenceSeed(sql, seed, OPS_PER_SEED);
      summaries.push(summary);
      process.stdout.write(
        `seed=${String(summary.seed).padStart(2, '0')} sent=${summary.totalOpsSent} committed=${summary.finalSeq} rejected=${summary.rejectedCount} dups=${summary.duplicateResends} reconnects=${summary.reconnects} cols=${summary.finalColumns} cards=${summary.finalCards} ms=${summary.durationMs}\n`
      );
    }

    const totalDurationMs = Date.now() - startedAt;
    const totalSubmitted = summaries.reduce((acc, s) => acc + s.totalOpsSent, 0);
    const totalCommitted = summaries.reduce((acc, s) => acc + s.finalSeq, 0);
    const totalRejected = summaries.reduce((acc, s) => acc + s.rejectedCount, 0);
    const summaryLines = [
      `Convergence fuzz summary (${summaries.length}/${TOTAL_SEEDS} seeds passed)`,
      `Clients per seed: 5 | Target ops per seed: ${OPS_PER_SEED}`,
      `Total ops sent: ${totalSubmitted} | Committed: ${totalCommitted} | Rejected: ${totalRejected}`,
      `Total runtime: ${(totalDurationMs / 1000).toFixed(2)}s`,
      '',
      ...summaries.map(
        (s) =>
          `seed=${String(s.seed).padStart(2, '0')} sent=${s.totalOpsSent} committed=${s.finalSeq} rejected=${s.rejectedCount} dups=${s.duplicateResends} reconnects=${s.reconnects} cols=${s.finalColumns} cards=${s.finalCards} ms=${s.durationMs}`
      )
    ];
    const report = `${summaryLines.join('\n')}\n`;
    process.stdout.write(`\n${report}`);

    const outPath = resolve(
      dirname(fileURLToPath(import.meta.url)),
      '..',
      'convergence-summary.txt'
    );
    await writeFile(outPath, report, 'utf8');
  } finally {
    await sql`TRUNCATE TABLE ops, cards, columns, invites, board_members, boards, users CASCADE`;
    await sql.end();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`${String(err)}\n`);
  process.exit(1);
});
