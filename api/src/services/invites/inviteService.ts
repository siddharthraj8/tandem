import { createHash, randomBytes } from 'node:crypto';
import {
  MAX_MARKER_INDEX,
  MAX_MEMBERS_PER_BOARD,
  MIN_MARKER_INDEX,
  type AcceptInviteResponse,
  type CreateInviteInput,
  type CreateInviteResponse,
  type InviteRole
} from '@tandem/shared';
import type postgres from 'postgres';
import type { DbClient } from '../../db/client.js';
import { conflict, forbidden, notFound, unprocessable } from '../../lib/errors.js';
import { requireBoardMembership } from '../boards/boardService.js';

interface InviteRow {
  id: string;
  board_id: string;
  role: InviteRole;
  expires_at: Date;
  max_uses: number;
  uses: number;
  revoked_at: Date | null;
  created_at: Date;
}

function hashInviteToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

function findLowestFreeMarkerIndex(usedMarkers: number[]): number | null {
  const usedSet = new Set(usedMarkers);
  for (let index = MIN_MARKER_INDEX; index <= MAX_MARKER_INDEX; index += 1) {
    if (!usedSet.has(index)) {
      return index;
    }
  }
  return null;
}

export interface CreateInviteServiceOptions {
  now?: () => number;
}

export function createInviteService(
  sql: DbClient,
  options: CreateInviteServiceOptions = {}
) {
  const now = options.now ?? Date.now;

  return {
    async createInvite(
      boardId: string,
      actorUserId: string,
      input: CreateInviteInput
    ): Promise<CreateInviteResponse> {
      const actor = await requireBoardMembership(sql, boardId, actorUserId);
      if (actor.role !== 'owner') {
        throw forbidden('Only the board owner can create invites');
      }

      const token = randomBytes(32).toString('base64url');
      const tokenHash = hashInviteToken(token);
      const expiresAt = new Date(now() + input.expiresInHours * 3_600_000);

      const rows = await sql<InviteRow[]>`
        INSERT INTO invites (board_id, token_hash, role, expires_at, max_uses, created_by)
        VALUES (${boardId}, ${tokenHash}, ${input.role}, ${expiresAt}, ${input.maxUses}, ${actorUserId})
        RETURNING id, board_id, role, expires_at, max_uses, uses, revoked_at, created_at
      `;
      const row = rows[0];
      if (!row) {
        throw new Error('Invite insert did not return a row');
      }

      return {
        invite: {
          id: row.id,
          boardId: row.board_id,
          role: row.role,
          expiresAt: row.expires_at.toISOString(),
          maxUses: row.max_uses,
          uses: row.uses,
          createdAt: row.created_at.toISOString()
        },
        token
      };
    },

    async revokeInvite(
      boardId: string,
      actorUserId: string,
      inviteId: string
    ): Promise<{ id: string; revokedAt: string }> {
      const actor = await requireBoardMembership(sql, boardId, actorUserId);
      if (actor.role !== 'owner') {
        throw forbidden('Only the board owner can revoke invites');
      }

      const existingRows = await sql<{ id: string; revoked_at: Date | null }[]>`
        SELECT id, revoked_at
        FROM invites
        WHERE id = ${inviteId} AND board_id = ${boardId}
      `;
      const existing = existingRows[0];
      if (!existing) {
        throw notFound('Invite not found');
      }

      if (existing.revoked_at) {
        return {
          id: existing.id,
          revokedAt: existing.revoked_at.toISOString()
        };
      }

      const updatedRows = await sql<{ id: string; revoked_at: Date }[]>`
        UPDATE invites
        SET revoked_at = now()
        WHERE id = ${inviteId} AND board_id = ${boardId} AND revoked_at IS NULL
        RETURNING id, revoked_at
      `;
      const updated = updatedRows[0];
      if (!updated) {
        throw notFound('Invite not found');
      }

      return {
        id: updated.id,
        revokedAt: updated.revoked_at.toISOString()
      };
    },

    async acceptInvite(rawToken: string, userId: string): Promise<AcceptInviteResponse> {
      const tokenHash = hashInviteToken(rawToken);

      return sql.begin(async (tx) => {
        const txSql = tx as unknown as postgres.Sql;

        const lookupRows = await txSql<{ board_id: string }[]>`
          SELECT board_id
          FROM invites
          WHERE token_hash = ${tokenHash}
        `;
        const lookup = lookupRows[0];
        if (!lookup) {
          throw notFound('Invite not found');
        }

        const boardRows = await txSql<{ id: string; title: string; deleted_at: Date | null }[]>`
          SELECT id, title, deleted_at
          FROM boards
          WHERE id = ${lookup.board_id}
          FOR UPDATE
        `;
        const board = boardRows[0];
        if (!board || board.deleted_at !== null) {
          throw notFound('Board not found');
        }

        const inviteRows = await txSql<InviteRow[]>`
          SELECT id, board_id, role, expires_at, max_uses, uses, revoked_at, created_at
          FROM invites
          WHERE token_hash = ${tokenHash}
          FOR UPDATE
        `;
        const invite = inviteRows[0];
        if (!invite) {
          throw notFound('Invite not found');
        }
        if (invite.revoked_at !== null) {
          throw unprocessable('Invite has been revoked', 'INVITE_REVOKED');
        }
        if (invite.expires_at.getTime() <= now()) {
          throw unprocessable('Invite has expired', 'INVITE_EXPIRED');
        }
        if (invite.uses >= invite.max_uses) {
          throw unprocessable('Invite has reached its maximum uses', 'INVITE_EXHAUSTED');
        }

        const existingMemberRows = await txSql<{ user_id: string }[]>`
          SELECT user_id
          FROM board_members
          WHERE board_id = ${board.id} AND user_id = ${userId}
        `;
        if (existingMemberRows.length > 0) {
          throw conflict('Already a member of this board', 'ALREADY_MEMBER');
        }

        const markerRows = await txSql<{ marker_index: number }[]>`
          SELECT marker_index
          FROM board_members
          WHERE board_id = ${board.id}
          ORDER BY marker_index ASC
        `;
        if (markerRows.length >= MAX_MEMBERS_PER_BOARD) {
          throw unprocessable('Board has reached the maximum of 6 members', 'BOARD_FULL');
        }

        const markerIndex = findLowestFreeMarkerIndex(markerRows.map((row) => row.marker_index));
        if (markerIndex === null) {
          throw unprocessable('Board has reached the maximum of 6 members', 'BOARD_FULL');
        }

        const incremented = await txSql<{ id: string }[]>`
          UPDATE invites
          SET uses = uses + 1
          WHERE id = ${invite.id} AND uses < max_uses
          RETURNING id
        `;
        if (incremented.length === 0) {
          throw unprocessable('Invite has reached its maximum uses', 'INVITE_EXHAUSTED');
        }

        const joinedRows = await txSql<{ joined_at: Date }[]>`
          INSERT INTO board_members (board_id, user_id, role, marker_index)
          VALUES (${board.id}, ${userId}, ${invite.role}, ${markerIndex})
          RETURNING joined_at
        `;
        const joined = joinedRows[0];
        if (!joined) {
          throw new Error('Board member insert did not return a row');
        }

        return {
          boardId: board.id,
          boardTitle: board.title,
          role: invite.role,
          markerIndex,
          joinedAt: joined.joined_at.toISOString()
        };
      });
    }
  };
}
