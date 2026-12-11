import type {
  BoardListItem,
  BoardRole,
  CreateBoardInput,
  RenameBoardInput
} from '@tandem/shared';
import type postgres from 'postgres';
import type { DbClient } from '../../db/client.js';
import { forbidden, notFound } from '../../lib/errors.js';

export interface BoardMembership {
  boardId: string;
  title: string;
  ownerId: string;
  role: BoardRole;
  markerIndex: number;
  seq: number;
  createdAt: Date;
}

interface BoardRow {
  id: string;
  title: string;
  owner_id: string;
  seq: string | number;
  created_at: Date;
  role: BoardRole;
  marker_index: number;
}

interface CreatedBoardRow {
  id: string;
  title: string;
  owner_id: string;
  seq: string | number;
  created_at: Date;
}

export async function requireBoardMembership(
  sql: DbClient | postgres.Sql,
  boardId: string,
  userId: string,
  lockBoard = false
): Promise<BoardMembership> {
  const rows = lockBoard
    ? await sql<BoardRow[]>`
        SELECT b.id, b.title, b.owner_id, b.seq, b.created_at, bm.role, bm.marker_index
        FROM boards b
        JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = ${userId}
        WHERE b.id = ${boardId} AND b.deleted_at IS NULL
        FOR UPDATE OF b
      `
    : await sql<BoardRow[]>`
        SELECT b.id, b.title, b.owner_id, b.seq, b.created_at, bm.role, bm.marker_index
        FROM boards b
        JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = ${userId}
        WHERE b.id = ${boardId} AND b.deleted_at IS NULL
      `;

  const row = rows[0];
  if (!row) {
    throw notFound('Board not found');
  }

  return {
    boardId: row.id,
    title: row.title,
    ownerId: row.owner_id,
    role: row.role,
    markerIndex: row.marker_index,
    seq: Number(row.seq),
    createdAt: row.created_at
  };
}

function toBoardListItem(row: BoardRow): BoardListItem {
  return {
    id: row.id,
    title: row.title,
    ownerId: row.owner_id,
    role: row.role,
    markerIndex: row.marker_index,
    seq: Number(row.seq),
    createdAt: row.created_at.toISOString()
  };
}

export function createBoardService(sql: DbClient) {
  return {
    async listBoards(userId: string): Promise<BoardListItem[]> {
      const rows = await sql<BoardRow[]>`
        SELECT b.id, b.title, b.owner_id, b.seq, b.created_at, bm.role, bm.marker_index
        FROM boards b
        JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = ${userId}
        WHERE b.deleted_at IS NULL
        ORDER BY b.created_at DESC, b.id ASC
      `;
      return rows.map(toBoardListItem);
    },

    async createBoard(userId: string, input: CreateBoardInput): Promise<BoardListItem> {
      return sql.begin(async (tx) => {
        const txSql = tx as unknown as postgres.Sql;
        const boardRows = await txSql<CreatedBoardRow[]>`
          INSERT INTO boards (owner_id, title)
          VALUES (${userId}, ${input.title})
          RETURNING id, title, owner_id, seq, created_at
        `;
        const board = boardRows[0];
        if (!board) {
          throw new Error('Board insert did not return a row');
        }

        await txSql`
          INSERT INTO board_members (board_id, user_id, role, marker_index)
          VALUES (${board.id}, ${userId}, 'owner', 0)
        `;

        return {
          id: board.id,
          title: board.title,
          ownerId: board.owner_id,
          role: 'owner',
          markerIndex: 0,
          seq: Number(board.seq),
          createdAt: board.created_at.toISOString()
        };
      });
    },

    async renameBoard(
      boardId: string,
      userId: string,
      input: RenameBoardInput
    ): Promise<BoardListItem> {
      return sql.begin(async (tx) => {
        const txSql = tx as unknown as postgres.Sql;
        const membership = await requireBoardMembership(txSql, boardId, userId, true);
        if (membership.role !== 'owner') {
          throw forbidden('Only the board owner can rename this board');
        }

        const updatedRows = await txSql<CreatedBoardRow[]>`
          UPDATE boards
          SET title = ${input.title}
          WHERE id = ${boardId} AND deleted_at IS NULL
          RETURNING id, title, owner_id, seq, created_at
        `;
        const updated = updatedRows[0];
        if (!updated) {
          throw notFound('Board not found');
        }

        return {
          id: updated.id,
          title: updated.title,
          ownerId: updated.owner_id,
          role: membership.role,
          markerIndex: membership.markerIndex,
          seq: Number(updated.seq),
          createdAt: updated.created_at.toISOString()
        };
      });
    },

    async deleteBoard(boardId: string, userId: string): Promise<void> {
      await sql.begin(async (tx) => {
        const txSql = tx as unknown as postgres.Sql;
        const membership = await requireBoardMembership(txSql, boardId, userId, true);
        if (membership.role !== 'owner') {
          throw forbidden('Only the board owner can delete this board');
        }

        await txSql`
          UPDATE boards
          SET deleted_at = now()
          WHERE id = ${boardId} AND deleted_at IS NULL
        `;
      });
    }
  };
}
