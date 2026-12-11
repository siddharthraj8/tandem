import { describe, expect, it } from 'vitest';
import {
  acceptInviteResponseSchema,
  boardListItemSchema,
  createBoardInputSchema,
  createInviteInputSchema,
  MAX_BOARD_TITLE_LENGTH,
  renameBoardInputSchema,
  updateMemberRoleInputSchema
} from '../src/index.js';

const ID_1 = '11111111-1111-4111-8111-111111111111';
const ID_2 = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-12-11T12:00:00.000Z';

describe('board and invite schemas', () => {
  it('accepts valid board, member, and invite payloads', () => {
    expect(createBoardInputSchema.parse({ title: '  Sprint board  ' })).toEqual({
      title: 'Sprint board'
    });
    expect(renameBoardInputSchema.parse({ title: 'Roadmap' })).toEqual({
      title: 'Roadmap'
    });
    expect(updateMemberRoleInputSchema.parse({ role: 'viewer' })).toEqual({
      role: 'viewer'
    });
    expect(createInviteInputSchema.parse({})).toEqual({
      role: 'editor',
      maxUses: 10,
      expiresInHours: 168
    });

    expect(
      boardListItemSchema.parse({
        id: ID_1,
        title: 'Sprint board',
        ownerId: ID_2,
        role: 'owner',
        markerIndex: 0,
        seq: 0,
        createdAt: NOW
      })
    ).toMatchObject({ role: 'owner', markerIndex: 0 });

    expect(
      acceptInviteResponseSchema.parse({
        boardId: ID_1,
        boardTitle: 'Sprint board',
        role: 'editor',
        markerIndex: 1,
        joinedAt: NOW
      })
    ).toMatchObject({ role: 'editor', markerIndex: 1 });
  });

  it('rejects invalid titles, owner role assignment, and out-of-range invite limits', () => {
    expect(() => createBoardInputSchema.parse({ title: '   ' })).toThrow();
    expect(() =>
      createBoardInputSchema.parse({ title: 'x'.repeat(MAX_BOARD_TITLE_LENGTH + 1) })
    ).toThrow();
    expect(() => updateMemberRoleInputSchema.parse({ role: 'owner' })).toThrow();
    expect(() => createInviteInputSchema.parse({ role: 'owner' })).toThrow();
    expect(() => createInviteInputSchema.parse({ maxUses: 0 })).toThrow();
    expect(() => createInviteInputSchema.parse({ expiresInHours: 0 })).toThrow();
  });
});
