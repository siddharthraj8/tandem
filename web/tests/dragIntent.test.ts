import type { BoardState } from '@tandem/shared';
import { describe, expect, it } from 'vitest';
import {
  computeDropSlotIndex,
  formatMoveAnnouncement,
  hasCardPositionChanged,
  makeColumnDropId,
  makeColumnSortId,
  parseColumnDropId,
  parseColumnSortId,
  resolveCardDropTarget,
  resolveColumnDropAfterId
} from '../src/lib/dragIntent';

const BOARD_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const COL_1 = '33333333-3333-4333-8333-333333333333';
const COL_2 = '44444444-4444-4444-8444-444444444444';
const COL_3 = '55555555-5555-4555-8555-555555555555';
const CARD_A = '66666666-6666-4666-8666-666666666666';
const CARD_B = '77777777-7777-4777-8777-777777777777';
const CARD_C = '88888888-8888-4888-8888-888888888888';
const CARD_X = '99999999-9999-4999-8999-999999999999';
const CARD_Y = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const T0 = '2026-12-11T12:00:00.000Z';

function makeState(): BoardState {
  return {
    board: { id: BOARD_ID, title: 'Sprint', ownerId: USER_ID, seq: 1, createdAt: T0 },
    members: [{ userId: USER_ID, displayName: 'Sid', role: 'owner', markerIndex: 0, joinedAt: T0 }],
    columnsById: {
      [COL_1]: { id: COL_1, boardId: BOARD_ID, title: 'To do', position: 'a0', createdAt: T0 },
      [COL_2]: {
        id: COL_2,
        boardId: BOARD_ID,
        title: 'In progress',
        position: 'a1',
        createdAt: T0
      },
      [COL_3]: { id: COL_3, boardId: BOARD_ID, title: 'Review', position: 'a2', createdAt: T0 }
    },
    columnOrder: [COL_1, COL_2, COL_3],
    cardsById: {
      [CARD_A]: {
        id: CARD_A,
        boardId: BOARD_ID,
        columnId: COL_1,
        title: 'Card A',
        description: '',
        position: 'a0',
        descVersion: 0,
        createdBy: USER_ID,
        updatedBy: USER_ID,
        createdAt: T0,
        updatedAt: T0
      },
      [CARD_B]: {
        id: CARD_B,
        boardId: BOARD_ID,
        columnId: COL_1,
        title: 'Card B',
        description: '',
        position: 'a1',
        descVersion: 0,
        createdBy: USER_ID,
        updatedBy: USER_ID,
        createdAt: T0,
        updatedAt: T0
      },
      [CARD_C]: {
        id: CARD_C,
        boardId: BOARD_ID,
        columnId: COL_1,
        title: 'Card C',
        description: '',
        position: 'a2',
        descVersion: 0,
        createdBy: USER_ID,
        updatedBy: USER_ID,
        createdAt: T0,
        updatedAt: T0
      },
      [CARD_X]: {
        id: CARD_X,
        boardId: BOARD_ID,
        columnId: COL_2,
        title: 'Card X',
        description: '',
        position: 'a0',
        descVersion: 0,
        createdBy: USER_ID,
        updatedBy: USER_ID,
        createdAt: T0,
        updatedAt: T0
      },
      [CARD_Y]: {
        id: CARD_Y,
        boardId: BOARD_ID,
        columnId: COL_2,
        title: 'Card Y',
        description: '',
        position: 'a1',
        descVersion: 0,
        createdBy: USER_ID,
        updatedBy: USER_ID,
        createdAt: T0,
        updatedAt: T0
      }
    },
    cardOrderByColumn: {
      [COL_1]: [CARD_A, CARD_B, CARD_C],
      [COL_2]: [CARD_X, CARD_Y],
      [COL_3]: []
    }
  };
}

describe('dragIntent helpers', () => {
  it('encodes and parses column drop/sort ids cleanly', () => {
    expect(parseColumnDropId(makeColumnDropId(COL_1))).toBe(COL_1);
    expect(parseColumnDropId('plain-id')).toBeNull();
    expect(parseColumnSortId(makeColumnSortId(COL_2))).toBe(COL_2);
    expect(parseColumnSortId('plain-id')).toBeNull();
  });

  it('resolves same-column card reorder up and down', () => {
    const state = makeState();

    const moveDown = resolveCardDropTarget({
      state,
      activeCardId: CARD_A,
      overId: CARD_B
    });
    expect(moveDown).toEqual({ cardId: CARD_A, columnId: COL_1, afterCardId: CARD_B });
    expect(hasCardPositionChanged(state, moveDown)).toBe(true);

    const moveUpToTop = resolveCardDropTarget({
      state,
      activeCardId: CARD_C,
      overId: CARD_A
    });
    expect(moveUpToTop).toEqual({ cardId: CARD_C, columnId: COL_1, afterCardId: null });
    expect(hasCardPositionChanged(state, moveUpToTop)).toBe(true);

    const selfHover = resolveCardDropTarget({
      state,
      activeCardId: CARD_B,
      overId: CARD_B
    });
    expect(selfHover).toEqual({ cardId: CARD_B, columnId: COL_1, afterCardId: CARD_A });
    expect(hasCardPositionChanged(state, selfHover)).toBe(false);
  });

  it('resolves cross-column card moves onto empty columns, card halves, and keyboard top', () => {
    const state = makeState();

    const intoEmpty = resolveCardDropTarget({
      state,
      activeCardId: CARD_A,
      overId: makeColumnDropId(COL_3)
    });
    expect(intoEmpty).toEqual({ cardId: CARD_A, columnId: COL_3, afterCardId: null });

    const topHalfX = resolveCardDropTarget({
      state,
      activeCardId: CARD_A,
      overId: CARD_X,
      activeCenterY: 110,
      overRect: { top: 100, height: 80 }
    });
    expect(topHalfX).toEqual({ cardId: CARD_A, columnId: COL_2, afterCardId: null });

    const bottomHalfX = resolveCardDropTarget({
      state,
      activeCardId: CARD_A,
      overId: CARD_X,
      activeCenterY: 160,
      overRect: { top: 100, height: 80 }
    });
    expect(bottomHalfX).toEqual({ cardId: CARD_A, columnId: COL_2, afterCardId: CARD_X });

    const keyboardCrossTallCard = resolveCardDropTarget({
      state,
      activeCardId: CARD_A,
      overId: CARD_X,
      activeTop: 100,
      activeCenterY: 165,
      overRect: { top: 100, height: 60 },
      isKeyboard: true
    });
    expect(keyboardCrossTallCard).toEqual({ cardId: CARD_A, columnId: COL_2, afterCardId: null });

    const intoCol2Tail = resolveCardDropTarget({
      state,
      activeCardId: CARD_A,
      overId: makeColumnDropId(COL_2),
      activeCenterY: 320,
      firstCardTop: 100
    });
    expect(intoCol2Tail).toEqual({ cardId: CARD_A, columnId: COL_2, afterCardId: CARD_Y });
  });

  it('computes column reorder targets, drop slot indexes, and screen reader announcements', () => {
    expect(resolveColumnDropAfterId([COL_1, COL_2, COL_3], COL_1, COL_3)).toEqual({
      columnId: COL_1,
      afterColumnId: COL_3
    });
    expect(resolveColumnDropAfterId([COL_1, COL_2, COL_3], COL_3, COL_1)).toEqual({
      columnId: COL_3,
      afterColumnId: null
    });
    expect(resolveColumnDropAfterId([COL_1, COL_2, COL_3], COL_2, COL_2)).toBeNull();

    expect(computeDropSlotIndex([CARD_A, CARD_B, CARD_C], CARD_A, null)).toBe(0);
    expect(computeDropSlotIndex([CARD_A, CARD_B, CARD_C], CARD_A, CARD_B)).toBe(1);
    expect(computeDropSlotIndex([CARD_X, CARD_Y], CARD_A, CARD_Y)).toBe(2);

    expect(formatMoveAnnouncement('Draft pricing page', 'Review', 0, 2)).toBe(
      'Moved Draft pricing page to Review, position 1 of 2.'
    );
  });
});
