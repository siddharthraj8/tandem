import {
  committedOpSchema,
  type ActivityItem,
  type ActivityQuery,
  type ActivityResponse
} from '@tandem/shared';
import type { DbClient } from '../../db/client.js';
import { requireBoardMembership } from './boardService.js';

interface ActivityRow {
  seq: string | number;
  op_id: string;
  actor_id: string;
  display_name: string;
  marker_index: number | null;
  type: string;
  payload: unknown;
  created_at: Date;
}

export function createActivityService(sql: DbClient) {
  return {
    async getBoardActivity(
      boardId: string,
      userId: string,
      query: ActivityQuery
    ): Promise<ActivityResponse> {
      await requireBoardMembership(sql, boardId, userId);

      const cursorClause =
        query.beforeSeq !== undefined ? sql`AND o.seq < ${query.beforeSeq}` : sql``;

      const rows = await sql<ActivityRow[]>`
        SELECT o.seq, o.op_id, o.actor_id, u.display_name, bm.marker_index, o.type, o.payload, o.created_at
        FROM ops o
        JOIN users u ON u.id = o.actor_id
        LEFT JOIN board_members bm ON bm.board_id = o.board_id AND bm.user_id = o.actor_id
        WHERE o.board_id = ${boardId}
        ${cursorClause}
        ORDER BY o.seq DESC
        LIMIT ${query.limit + 1}
      `;

      const hasMore = rows.length > query.limit;
      const pageRows = rows.slice(0, query.limit);

      const items: ActivityItem[] = pageRows.map((row) => {
        const rawPayload =
          typeof row.payload === 'string'
            ? (JSON.parse(row.payload) as Record<string, unknown>)
            : (row.payload as Record<string, unknown>);

        const op = committedOpSchema.parse({
          ...rawPayload,
          type: row.type
        });

        return {
          seq: Number(row.seq),
          opId: row.op_id,
          actorId: row.actor_id,
          actorDisplayName: row.display_name,
          actorMarkerIndex: row.marker_index,
          type: row.type,
          op,
          createdAt: row.created_at.toISOString()
        };
      });

      const lastItem = items[items.length - 1];
      return {
        items,
        nextBeforeSeq: hasMore && lastItem ? lastItem.seq : null
      };
    }
  };
}
