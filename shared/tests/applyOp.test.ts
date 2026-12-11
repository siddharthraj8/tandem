import { describe, expect, it } from 'vitest';
import { applyCommittedOp, applyOptimisticOp, replayCommittedOps } from '../src/applyOp.js';
import type { BoardState, CommittedOpEnvelope } from '../src/messages.js';

const BOARD_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const EDITOR_ID = '33333333-3333-4333-8333-333333333333';
const COL_1 = '44444444-4444-4444-8444-444444444444';
const COL_2 = '55555555-5555-4555-8555-555555555555';
const CARD_1 = '66666666-6666-4666-8666-666666666666';
const CARD_2 = '77777777-7777-4777-8777-777777777777';
const T0 = '2026-12-11T12:00:00.000Z';
const T1 = '2026-12-11T12:01:00.000Z';
const T2 = '2026-12-11T12:02:00.000Z';

function makeEmptyState(): BoardState {
  return {
    board: {
      id: BOARD_ID,
      title: 'Sprint board',
      ownerId: OWNER_ID,
      seq: 0,
      createdAt: T0
    },
    members: [
      {
        userId: OWNER_ID,
        displayName: 'Sid',
        role: 'owner',
        markerIndex: 0,
        joinedAt: T0
      },
      {
        userId: EDITOR_ID,
        displayName: 'Maya',
        role: 'editor',
        markerIndex: 1,
        joinedAt: T0
      }
    ],
    columnsById: {},
    columnOrder: [],
    cardsById: {},
    cardOrderByColumn: {}
  };
}

describe('applyCommittedOp and replayCommittedOps', () => {
  it('applies all committed op types purely and ignores duplicate seq', () => {
    const initial = makeEmptyState();

    const envelopes: CommittedOpEnvelope[] = [
      {
        seq: 1,
        opId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        actorId: OWNER_ID,
        createdAt: T1,
        op: {
          type: 'column.create',
          columnId: COL_1,
          title: 'To do',
          position: 'a0'
        }
      },
      {
        seq: 2,
        opId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
        actorId: OWNER_ID,
        createdAt: T1,
        op: {
          type: 'column.create',
          columnId: COL_2,
          title: 'Review',
          position: 'a1'
        }
      },
      {
        seq: 3,
        opId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
        actorId: EDITOR_ID,
        createdAt: T1,
        op: {
          type: 'column.rename',
          columnId: COL_1,
          title: 'Backlog',
          previousTitle: 'To do'
        }
      },
      {
        seq: 4,
        opId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
        actorId: EDITOR_ID,
        createdAt: T1,
        op: {
          type: 'column.move',
          columnId: COL_2,
          title: 'Review',
          afterColumnId: null,
          position: 'Zz'
        }
      },
      {
        seq: 5,
        opId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
        actorId: OWNER_ID,
        createdAt: T1,
        op: {
          type: 'card.create',
          cardId: CARD_1,
          columnId: COL_1,
          columnTitle: 'Backlog',
          title: 'Draft pricing page',
          description: 'Initial draft',
          position: 'a0',
          descVersion: 0
        }
      },
      {
        seq: 6,
        opId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
        actorId: EDITOR_ID,
        createdAt: T2,
        op: {
          type: 'card.create',
          cardId: CARD_2,
          columnId: COL_1,
          columnTitle: 'Backlog',
          title: 'Fix Safari redirect',
          description: '',
          position: 'a1',
          descVersion: 0
        }
      },
      {
        seq: 7,
        opId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7',
        actorId: EDITOR_ID,
        createdAt: T2,
        op: {
          type: 'card.update',
          cardId: CARD_1,
          columnId: COL_1,
          titleSnapshot: 'Draft pricing page',
          description: 'Two tiers',
          descVersion: 1
        }
      },
      {
        seq: 8,
        opId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8',
        actorId: OWNER_ID,
        createdAt: T2,
        op: {
          type: 'card.move',
          cardId: CARD_1,
          title: 'Draft pricing page',
          fromColumnId: COL_1,
          fromColumnTitle: 'Backlog',
          toColumnId: COL_2,
          toColumnTitle: 'Review',
          afterCardId: null,
          position: 'a0'
        }
      },
      {
        seq: 9,
        opId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9',
        actorId: EDITOR_ID,
        createdAt: T2,
        op: {
          type: 'card.delete',
          cardId: CARD_2,
          columnId: COL_1,
          columnTitle: 'Backlog',
          title: 'Fix Safari redirect'
        }
      },
      {
        seq: 10,
        opId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10',
        actorId: OWNER_ID,
        createdAt: T2,
        op: {
          type: 'column.delete',
          columnId: COL_1,
          title: 'Backlog'
        }
      }
    ];

    const finalState = replayCommittedOps(initial, [envelopes[4]!, ...envelopes.slice(0, 4), ...envelopes.slice(5)]);

    expect(initial.board.seq).toBe(0);
    expect(initial.columnOrder).toEqual([]);
    expect(finalState.board.seq).toBe(10);
    expect(finalState.columnOrder).toEqual([COL_2]);
    expect(finalState.cardOrderByColumn[COL_2]).toEqual([CARD_1]);
    expect(finalState.cardsById[CARD_1]).toMatchObject({
      title: 'Draft pricing page',
      description: 'Two tiers',
      descVersion: 1,
      createdBy: OWNER_ID,
      updatedBy: OWNER_ID,
      createdAt: T1,
      updatedAt: T2
    });
    expect(finalState.cardsById[CARD_2]).toBeUndefined();
    expect(finalState.columnsById[COL_1]).toBeUndefined();

    const afterDuplicate = applyCommittedOp(finalState, envelopes[7]!);
    expect(afterDuplicate).toBe(finalState);
  });

  it('applies rebalanced positions deterministically', () => {
    const initial = makeEmptyState();
    const state = replayCommittedOps(initial, [
      {
        seq: 1,
        opId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
        actorId: OWNER_ID,
        createdAt: T1,
        op: {
          type: 'column.create',
          columnId: COL_1,
          title: 'To do',
          position: 'a0'
        }
      },
      {
        seq: 2,
        opId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
        actorId: OWNER_ID,
        createdAt: T1,
        op: {
          type: 'card.create',
          cardId: CARD_1,
          columnId: COL_1,
          columnTitle: 'To do',
          title: 'First',
          description: '',
          position: 'a0',
          descVersion: 0
        }
      },
      {
        seq: 3,
        opId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
        actorId: OWNER_ID,
        createdAt: T2,
        op: {
          type: 'card.create',
          cardId: CARD_2,
          columnId: COL_1,
          columnTitle: 'To do',
          title: 'Second',
          description: '',
          position: 'a0',
          descVersion: 0,
          rebalanced: [
            { id: CARD_2, position: 'a0' },
            { id: CARD_1, position: 'a1' }
          ]
        }
      }
    ]);

    expect(state.cardOrderByColumn[COL_1]).toEqual([CARD_2, CARD_1]);
    expect(state.cardsById[CARD_1]?.position).toBe('a1');
    expect(state.cardsById[CARD_2]?.position).toBe('a0');
  });

  it('applies optimistic ops cleanly and leaves untouched columns referentially identical', () => {
    const base = replayCommittedOps(makeEmptyState(), [
      {
        seq: 1,
        opId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
        actorId: OWNER_ID,
        createdAt: T1,
        op: { type: 'column.create', columnId: COL_1, title: 'To do', position: 'a0' }
      },
      {
        seq: 2,
        opId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
        actorId: OWNER_ID,
        createdAt: T1,
        op: { type: 'column.create', columnId: COL_2, title: 'Review', position: 'a1' }
      }
    ]);

    const withCard = applyOptimisticOp(base, {
      actorId: EDITOR_ID,
      createdAt: T2,
      op: {
        type: 'card.create',
        cardId: CARD_1,
        columnId: COL_1,
        title: 'Optimistic card',
        description: ''
      }
    });

    expect(withCard.board.seq).toBe(2);
    expect(withCard.cardOrderByColumn[COL_1]).toEqual([CARD_1]);
    expect(withCard.cardsById[CARD_1]?.descVersion).toBe(0);
    expect(withCard.cardOrderByColumn[COL_2]).toBe(base.cardOrderByColumn[COL_2]);
    expect(withCard.columnsById[COL_2]).toBe(base.columnsById[COL_2]);

    const renamed = applyOptimisticOp(withCard, {
      actorId: EDITOR_ID,
      createdAt: T2,
      op: {
        type: 'card.update',
        cardId: CARD_1,
        title: 'Renamed optimistic card',
        description: 'With notes',
        baseDescVersion: 0
      }
    });
    expect(renamed.cardsById[CARD_1]?.title).toBe('Renamed optimistic card');
    expect(renamed.cardsById[CARD_1]?.descVersion).toBe(1);
    expect(renamed.cardOrderByColumn[COL_1]).toBe(withCard.cardOrderByColumn[COL_1]);
  });
});
