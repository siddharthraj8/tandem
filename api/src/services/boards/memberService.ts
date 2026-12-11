import type {
  BoardMemberDetails,
  BoardRole,
  UpdateMemberRoleInput
} from '@tandem/shared';
import type postgres from 'postgres';
import type { DbClient } from '../../db/client.js';
import { forbidden, notFound, unprocessable } from '../../lib/errors.js';
import { requireBoardMembership } from './boardService.js';

interface MemberRow {
  board_id: string;
  user_id: string;
  display_name: string;
  role: BoardRole;
  marker_index: number;
  joined_at: Date;
}

function toMemberDetails(row: MemberRow): BoardMemberDetails {
  return {
    boardId: row.board_id,
    userId: row.user_id,
    displayName: row.display_name,
    role: row.role,
    markerIndex: row.marker_index,
    joinedAt: row.joined_at.toISOString()
  };
}

export function createMemberService(sql: DbClient) {
  return {
    async listMembers(boardId: string, userId: string): Promise<BoardMemberDetails[]> {
      await requireBoardMembership(sql, boardId, userId);

      const rows = await sql<MemberRow[]>`
        SELECT bm.board_id, bm.user_id, u.display_name, bm.role, bm.marker_index, bm.joined_at
        FROM board_members bm
        JOIN users u ON u.id = bm.user_id
        WHERE bm.board_id = ${boardId}
        ORDER BY bm.marker_index ASC, bm.joined_at ASC
      `;

      return rows.map(toMemberDetails);
    },

    async updateMemberRole(
      boardId: string,
      actorUserId: string,
      targetUserId: string,
      input: UpdateMemberRoleInput
    ): Promise<BoardMemberDetails> {
      return sql.begin(async (tx) => {
        const txSql = tx as unknown as postgres.Sql;
        const actor = await requireBoardMembership(txSql, boardId, actorUserId, true);
        if (actor.role !== 'owner') {
          throw forbidden('Only the board owner can change member roles');
        }

        const targetRows = await txSql<MemberRow[]>`
          SELECT bm.board_id, bm.user_id, u.display_name, bm.role, bm.marker_index, bm.joined_at
          FROM board_members bm
          JOIN users u ON u.id = bm.user_id
          WHERE bm.board_id = ${boardId} AND bm.user_id = ${targetUserId}
        `;
        const target = targetRows[0];
        if (!target) {
          throw notFound('Board member not found');
        }

        if (target.role === 'owner' || targetUserId === actor.ownerId) {
          throw unprocessable('Cannot change the board owner role', 'OWNER_ROLE_IMMUTABLE');
        }

        await txSql`
          UPDATE board_members
          SET role = ${input.role}
          WHERE board_id = ${boardId} AND user_id = ${targetUserId}
        `;

        return toMemberDetails({
          ...target,
          role: input.role
        });
      });
    },

    async removeMember(
      boardId: string,
      actorUserId: string,
      targetUserId: string
    ): Promise<{ boardId: string; userId: string; removed: true }> {
      return sql.begin(async (tx) => {
        const txSql = tx as unknown as postgres.Sql;
        const actor = await requireBoardMembership(txSql, boardId, actorUserId, true);
        if (actor.role !== 'owner') {
          throw forbidden('Only the board owner can remove members');
        }

        const targetRows = await txSql<{ role: BoardRole }[]>`
          SELECT role
          FROM board_members
          WHERE board_id = ${boardId} AND user_id = ${targetUserId}
        `;
        const target = targetRows[0];
        if (!target) {
          throw notFound('Board member not found');
        }

        if (target.role === 'owner' || targetUserId === actor.ownerId) {
          throw unprocessable('Cannot remove the board owner', 'CANNOT_REMOVE_OWNER');
        }

        await txSql`
          DELETE FROM board_members
          WHERE board_id = ${boardId} AND user_id = ${targetUserId}
        `;

        return {
          boardId,
          userId: targetUserId,
          removed: true
        };
      });
    }
  };
}
