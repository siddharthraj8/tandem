import type {
  BoardMemberState,
  BoardRole,
  BoardSnapshotResponse,
  CardState,
  ColumnState
} from '@tandem/shared';
import type postgres from 'postgres';
import type { DbClient } from '../../db/client.js';
import { notFound } from '../../lib/errors.js';

interface BoardHeaderRow {
  id: string;
  title: string;
  owner_id: string;
  seq: string | number;
  created_at: Date;
}

interface MemberRow {
  user_id: string;
  display_name: string;
  role: BoardRole;
  marker_index: number;
  joined_at: Date;
}

interface ColumnRow {
  id: string;
  board_id: string;
  title: string;
  position: string;
  created_at: Date;
}

interface CardRow {
  id: string;
  board_id: string;
  column_id: string;
  title: string;
  description: string;
  position: string;
  desc_version: number;
  created_by: string;
  created_at: Date;
  updated_at: Date;
}

export async function loadBoardSnapshot(
  sql: DbClient,
  boardId: string,
  userId?: string
): Promise<BoardSnapshotResponse> {
  return sql.begin('ISOLATION LEVEL REPEATABLE READ READ ONLY', async (tx) => {
    const txSql = tx as unknown as postgres.Sql;

    const boardRows = userId
      ? await txSql<BoardHeaderRow[]>`
          SELECT b.id, b.title, b.owner_id, b.seq, b.created_at
          FROM boards b
          JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = ${userId}
          WHERE b.id = ${boardId} AND b.deleted_at IS NULL
        `
      : await txSql<BoardHeaderRow[]>`
          SELECT id, title, owner_id, seq, created_at
          FROM boards
          WHERE id = ${boardId} AND deleted_at IS NULL
        `;

    const boardRow = boardRows[0];
    if (!boardRow) {
      throw notFound('Board not found');
    }

    const seq = Number(boardRow.seq);

    const memberRows = await txSql<MemberRow[]>`
      SELECT bm.user_id, u.display_name, bm.role, bm.marker_index, bm.joined_at
      FROM board_members bm
      JOIN users u ON u.id = bm.user_id
      WHERE bm.board_id = ${boardId}
      ORDER BY bm.marker_index ASC, bm.joined_at ASC
    `;

    const columnRows = await txSql<ColumnRow[]>`
      SELECT id, board_id, title, position, created_at
      FROM columns
      WHERE board_id = ${boardId} AND deleted_at IS NULL
      ORDER BY position, id
    `;

    const cardRows = await txSql<CardRow[]>`
      SELECT id, board_id, column_id, title, description, position, desc_version, created_by, created_at, updated_at
      FROM cards
      WHERE board_id = ${boardId} AND deleted_at IS NULL
      ORDER BY position, id
    `;

    const actorRows = await txSql<{ card_id: string; actor_id: string }[]>`
      SELECT DISTINCT ON ((payload->>'cardId'))
        (payload->>'cardId')::uuid AS card_id,
        actor_id
      FROM ops
      WHERE board_id = ${boardId}
        AND type LIKE 'card.%'
        AND payload ? 'cardId'
      ORDER BY (payload->>'cardId'), seq DESC
    `;

    const latestActorByCard = new Map(actorRows.map((row) => [row.card_id, row.actor_id]));

    const members: BoardMemberState[] = memberRows.map((row) => ({
      userId: row.user_id,
      displayName: row.display_name,
      role: row.role,
      markerIndex: row.marker_index,
      joinedAt: row.joined_at.toISOString()
    }));

    const columnsById: Record<string, ColumnState> = {};
    const columnOrder: string[] = [];
    const cardOrderByColumn: Record<string, string[]> = {};

    for (const row of columnRows) {
      columnsById[row.id] = {
        id: row.id,
        boardId: row.board_id,
        title: row.title,
        position: row.position,
        createdAt: row.created_at.toISOString()
      };
      columnOrder.push(row.id);
      cardOrderByColumn[row.id] = [];
    }

    const cardsById: Record<string, CardState> = {};
    for (const row of cardRows) {
      const columnIds = cardOrderByColumn[row.column_id];
      if (!columnIds) {
        continue;
      }
      cardsById[row.id] = {
        id: row.id,
        boardId: row.board_id,
        columnId: row.column_id,
        title: row.title,
        description: row.description,
        position: row.position,
        descVersion: row.desc_version,
        createdBy: row.created_by,
        updatedBy: latestActorByCard.get(row.id) ?? row.created_by,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString()
      };
      columnIds.push(row.id);
    }

    return {
      seq,
      state: {
        board: {
          id: boardRow.id,
          title: boardRow.title,
          ownerId: boardRow.owner_id,
          seq,
          createdAt: boardRow.created_at.toISOString()
        },
        members,
        columnsById,
        columnOrder,
        cardsById,
        cardOrderByColumn
      }
    };
  });
}

export function createStateService(sql: DbClient) {
  return {
    getBoardState(boardId: string, userId: string): Promise<BoardSnapshotResponse> {
      return loadBoardSnapshot(sql, boardId, userId);
    }
  };
}
