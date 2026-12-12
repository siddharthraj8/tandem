import { randomUUID } from 'node:crypto';
import type { BoardListItem } from '@tandem/shared';
import type postgres from 'postgres';
import type { DbClient } from '../../db/client.js';
import { createOpEngine } from '../ops/opEngine.js';

export const DEMO_BOT_EMAIL = 'bot@tandem.local';
export const DEMO_BOT_DISPLAY_NAME = 'Maya (bot)';
const DEMO_BOT_DISABLED_HASH = '!bot-account-login-disabled!';

export async function ensureDemoBotUser(sql: DbClient | postgres.Sql): Promise<{
  id: string;
  displayName: string;
}> {
  const rows = await sql<{ id: string; display_name: string }[]>`
    INSERT INTO users (email, password_hash, display_name)
    VALUES (${DEMO_BOT_EMAIL}, ${DEMO_BOT_DISABLED_HASH}, ${DEMO_BOT_DISPLAY_NAME})
    ON CONFLICT (email) DO UPDATE
      SET display_name = EXCLUDED.display_name
    RETURNING id, display_name
  `;
  const bot = rows[0];
  if (!bot) {
    throw new Error('Failed to upsert demo bot user');
  }
  return {
    id: bot.id,
    displayName: bot.display_name
  };
}

export async function findDemoBotUserId(sql: DbClient): Promise<string | null> {
  const rows = await sql<{ id: string }[]>`
    SELECT id FROM users WHERE email = ${DEMO_BOT_EMAIL} LIMIT 1
  `;
  return rows[0]?.id ?? null;
}

export function createDemoService(sql: DbClient) {
  const opEngine = createOpEngine(sql);

  return {
    async createDemoBoard(ownerId: string): Promise<BoardListItem> {
      const bot = await ensureDemoBotUser(sql);

      const board = await sql.begin(async (tx) => {
        const txSql = tx as unknown as postgres.Sql;
        const boardRows = await txSql<{
          id: string;
          title: string;
          owner_id: string;
          seq: string | number;
          created_at: Date;
        }[]>`
          INSERT INTO boards (owner_id, title)
          VALUES (${ownerId}, 'Launch sprint')
          RETURNING id, title, owner_id, seq, created_at
        `;
        const createdBoard = boardRows[0];
        if (!createdBoard) {
          throw new Error('Demo board insert did not return a row');
        }

        await txSql`
          INSERT INTO board_members (board_id, user_id, role, marker_index)
          VALUES
            (${createdBoard.id}, ${ownerId}, 'owner', 0),
            (${createdBoard.id}, ${bot.id}, 'editor', 1)
        `;

        return createdBoard;
      });

      const todoColId = randomUUID();
      const inProgressColId = randomUUID();
      const reviewColId = randomUUID();

      const seedOps: Array<{ actorId: string; op: Parameters<typeof opEngine.applyClientOp>[0]['op'] }> =
        [
          {
            actorId: ownerId,
            op: { type: 'column.create', columnId: todoColId, title: 'To do' }
          },
          {
            actorId: ownerId,
            op: { type: 'column.create', columnId: inProgressColId, title: 'In progress' }
          },
          {
            actorId: ownerId,
            op: { type: 'column.create', columnId: reviewColId, title: 'Review' }
          },
          {
            actorId: ownerId,
            op: {
              type: 'card.create',
              cardId: randomUUID(),
              columnId: todoColId,
              title: 'Draft pricing page',
              description: 'Compare starter, pro, and campus team plans.'
            }
          },
          {
            actorId: bot.id,
            op: {
              type: 'card.create',
              cardId: randomUUID(),
              columnId: todoColId,
              title: 'Fix login redirect on Safari',
              description: 'Verify return path when session storage clears on reload.'
            }
          },
          {
            actorId: ownerId,
            op: {
              type: 'card.create',
              cardId: randomUUID(),
              columnId: todoColId,
              title: 'Add keyboard move shortcuts hint',
              description: ''
            }
          },
          {
            actorId: bot.id,
            op: {
              type: 'card.create',
              cardId: randomUUID(),
              columnId: inProgressColId,
              title: 'Interview 3 users',
              description: 'Capture onboarding notes from two student founders and one PM.'
            }
          },
          {
            actorId: ownerId,
            op: {
              type: 'card.create',
              cardId: randomUUID(),
              columnId: inProgressColId,
              title: 'Measure column render cost under load',
              description: ''
            }
          },
          {
            actorId: bot.id,
            op: {
              type: 'card.create',
              cardId: randomUUID(),
              columnId: reviewColId,
              title: 'Check contrast on Mist and Channel',
              description: 'Confirm AA compliance across all six collaborator markers.'
            }
          }
        ];

      let latestSeq = Number(board.seq);
      for (const entry of seedOps) {
        const applied = await opEngine.applyClientOp({
          boardId: board.id,
          actorId: entry.actorId,
          opId: randomUUID(),
          op: entry.op
        });
        if (applied.kind === 'applied') {
          latestSeq = applied.seq;
        }
      }

      return {
        id: board.id,
        title: board.title,
        ownerId: board.owner_id,
        role: 'owner',
        markerIndex: 0,
        seq: latestSeq,
        createdAt: board.created_at.toISOString()
      };
    }
  };
}
