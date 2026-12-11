import { describe, expect, it } from 'vitest';
import {
  boardRoleSchema,
  clientOpSchema,
  committedOpSchema,
  inviteRoleSchema,
  MAX_CARD_DESCRIPTION_LENGTH,
  MAX_CARD_TITLE_LENGTH,
  MAX_COLUMN_TITLE_LENGTH,
  rejectCodeSchema
} from '../src/index.js';

const ID_1 = '11111111-1111-4111-8111-111111111111';
const ID_2 = '22222222-2222-4222-8222-222222222222';
const ID_3 = '33333333-3333-4333-8333-333333333333';

describe('role and reject schemas', () => {
  it('accepts valid board roles, invite roles, and reject codes', () => {
    for (const role of ['owner', 'editor', 'viewer']) {
      expect(boardRoleSchema.parse(role)).toBe(role);
    }
    for (const role of ['editor', 'viewer']) {
      expect(inviteRoleSchema.parse(role)).toBe(role);
    }
    for (const code of [
      'FORBIDDEN',
      'NOT_FOUND',
      'COLUMN_NOT_EMPTY',
      'CONFLICT',
      'LIMIT_EXCEEDED',
      'INVALID'
    ]) {
      expect(rejectCodeSchema.parse(code)).toBe(code);
    }
  });

  it('rejects invalid roles and reject codes', () => {
    expect(() => boardRoleSchema.parse('admin')).toThrow();
    expect(() => inviteRoleSchema.parse('owner')).toThrow();
    expect(() => rejectCodeSchema.parse('UNKNOWN')).toThrow();
  });
});

describe('clientOpSchema', () => {
  it('accepts all valid client op types', () => {
    expect(
      clientOpSchema.parse({
        type: 'column.create',
        columnId: ID_1,
        title: 'To do',
        afterColumnId: null
      })
    ).toEqual({
      type: 'column.create',
      columnId: ID_1,
      title: 'To do',
      afterColumnId: null
    });

    expect(
      clientOpSchema.parse({
        type: 'column.rename',
        columnId: ID_1,
        title: 'In progress'
      })
    ).toEqual({
      type: 'column.rename',
      columnId: ID_1,
      title: 'In progress'
    });

    expect(
      clientOpSchema.parse({
        type: 'column.move',
        columnId: ID_1,
        afterColumnId: ID_2,
        title: 'In progress'
      })
    ).toEqual({
      type: 'column.move',
      columnId: ID_1,
      afterColumnId: ID_2,
      title: 'In progress'
    });

    expect(
      clientOpSchema.parse({
        type: 'column.delete',
        columnId: ID_1
      })
    ).toEqual({
      type: 'column.delete',
      columnId: ID_1
    });

    expect(
      clientOpSchema.parse({
        type: 'card.create',
        cardId: ID_2,
        columnId: ID_1,
        title: 'Fix login redirect on Safari'
      })
    ).toEqual({
      type: 'card.create',
      cardId: ID_2,
      columnId: ID_1,
      title: 'Fix login redirect on Safari',
      description: ''
    });

    expect(
      clientOpSchema.parse({
        type: 'card.update',
        cardId: ID_2,
        description: 'Reproduced on iOS 18',
        baseDescVersion: 0
      })
    ).toEqual({
      type: 'card.update',
      cardId: ID_2,
      description: 'Reproduced on iOS 18',
      baseDescVersion: 0
    });

    expect(
      clientOpSchema.parse({
        type: 'card.move',
        cardId: ID_2,
        toColumnId: ID_3,
        afterCardId: null
      })
    ).toEqual({
      type: 'card.move',
      cardId: ID_2,
      toColumnId: ID_3,
      afterCardId: null
    });

    expect(
      clientOpSchema.parse({
        type: 'card.delete',
        cardId: ID_2,
        title: 'Fix login redirect on Safari'
      })
    ).toEqual({
      type: 'card.delete',
      cardId: ID_2,
      title: 'Fix login redirect on Safari'
    });
  });

  it('rejects computed positions, invalid bounds, missing baseDescVersion, and empty updates', () => {
    expect(() =>
      clientOpSchema.parse({
        type: 'card.create',
        cardId: ID_2,
        columnId: ID_1,
        title: 'Card',
        position: 'a0'
      })
    ).toThrow();

    expect(() =>
      clientOpSchema.parse({
        type: 'card.move',
        cardId: ID_2,
        toColumnId: ID_3,
        afterCardId: null,
        position: 'a1'
      })
    ).toThrow();

    expect(() =>
      clientOpSchema.parse({
        type: 'column.create',
        columnId: ID_1,
        title: '   '
      })
    ).toThrow();

    expect(() =>
      clientOpSchema.parse({
        type: 'column.create',
        columnId: ID_1,
        title: 'x'.repeat(MAX_COLUMN_TITLE_LENGTH + 1)
      })
    ).toThrow();

    expect(() =>
      clientOpSchema.parse({
        type: 'card.create',
        cardId: ID_2,
        columnId: ID_1,
        title: 'x'.repeat(MAX_CARD_TITLE_LENGTH + 1)
      })
    ).toThrow();

    expect(() =>
      clientOpSchema.parse({
        type: 'card.create',
        cardId: ID_2,
        columnId: ID_1,
        title: 'Card',
        description: 'x'.repeat(MAX_CARD_DESCRIPTION_LENGTH + 1)
      })
    ).toThrow();

    expect(() =>
      clientOpSchema.parse({
        type: 'card.update',
        cardId: ID_2
      })
    ).toThrow();

    expect(() =>
      clientOpSchema.parse({
        type: 'card.update',
        cardId: ID_2,
        description: 'Updated without base version'
      })
    ).toThrow();

    expect(() =>
      clientOpSchema.parse({
        type: 'card.delete',
        cardId: 'not-a-uuid'
      })
    ).toThrow();
  });
});

describe('committedOpSchema', () => {
  it('accepts all valid server-resolved committed ops', () => {
    const ops = [
      {
        type: 'column.create',
        columnId: ID_1,
        title: 'To do',
        position: 'a0'
      },
      {
        type: 'column.rename',
        columnId: ID_1,
        title: 'Backlog',
        previousTitle: 'To do'
      },
      {
        type: 'column.move',
        columnId: ID_1,
        title: 'Backlog',
        afterColumnId: null,
        position: 'Zz'
      },
      {
        type: 'column.delete',
        columnId: ID_1,
        title: 'Backlog'
      },
      {
        type: 'card.create',
        cardId: ID_2,
        columnId: ID_1,
        columnTitle: 'To do',
        title: 'Draft pricing page',
        description: '',
        position: 'a0',
        descVersion: 0
      },
      {
        type: 'card.update',
        cardId: ID_2,
        columnId: ID_1,
        titleSnapshot: 'Draft pricing page',
        description: 'Two tiers only',
        descVersion: 1
      },
      {
        type: 'card.move',
        cardId: ID_2,
        title: 'Draft pricing page',
        fromColumnId: ID_1,
        fromColumnTitle: 'To do',
        toColumnId: ID_3,
        toColumnTitle: 'Review',
        afterCardId: null,
        position: 'a0'
      },
      {
        type: 'card.delete',
        cardId: ID_2,
        columnId: ID_3,
        columnTitle: 'Review',
        title: 'Draft pricing page'
      }
    ];

    for (const op of ops) {
      expect(committedOpSchema.parse(op)).toEqual(op);
    }
  });

  it('rejects committed ops missing resolved position or title snapshots', () => {
    expect(() =>
      committedOpSchema.parse({
        type: 'card.create',
        cardId: ID_2,
        columnId: ID_1,
        columnTitle: 'To do',
        title: 'Card',
        description: '',
        descVersion: 0
      })
    ).toThrow();

    expect(() =>
      committedOpSchema.parse({
        type: 'card.move',
        cardId: ID_2,
        toColumnId: ID_3,
        afterCardId: null,
        position: 'a0'
      })
    ).toThrow();
  });
});
