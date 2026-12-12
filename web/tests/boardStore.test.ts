import type { ActivityItem, BoardState, ClientMessage, CommittedOpEnvelope } from '@tandem/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MemberMarker } from '../src/components/MemberMarker';
import { BoardAnnouncer } from '../src/components/board/BoardAnnouncer';
import { formatActivityText } from '../src/lib/activityFormat';
import { boardReducer, INITIAL_BOARD_STORE_STATE } from '../src/state/boardReducer';
import { BoardStore } from '../src/state/boardStore';

const BOARD_ID = '11111111-1111-4111-8111-111111111111';
const SID_ID = '22222222-2222-4222-8222-222222222222';
const MAYA_ID = '33333333-3333-4333-8333-333333333333';
const COL_1 = '44444444-4444-4444-8444-444444444444';
const COL_2 = '55555555-5555-4555-8555-555555555555';
const COL_3 = '66666666-6666-4666-8666-666666666666';
const CARD_1 = '77777777-7777-4777-8777-777777777777';
const CARD_2 = '88888888-8888-4888-8888-888888888888';
const CARD_3 = '99999999-9999-4999-8999-999999999999';
const CARD_4 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const T0 = '2026-12-11T12:00:00.000Z';
const T1 = '2026-12-11T12:01:00.000Z';

function makeSeedBoardState(): BoardState {
  return {
    board: {
      id: BOARD_ID,
      title: 'Sprint board',
      ownerId: SID_ID,
      seq: 2,
      createdAt: T0
    },
    members: [
      { userId: SID_ID, displayName: 'Sid', role: 'owner', markerIndex: 0, joinedAt: T0 },
      { userId: MAYA_ID, displayName: 'Maya', role: 'editor', markerIndex: 1, joinedAt: T0 }
    ],
    columnsById: {
      [COL_1]: { id: COL_1, boardId: BOARD_ID, title: 'To do', position: 'a0', createdAt: T0 },
      [COL_2]: { id: COL_2, boardId: BOARD_ID, title: 'In progress', position: 'a1', createdAt: T0 },
      [COL_3]: { id: COL_3, boardId: BOARD_ID, title: 'Review', position: 'a2', createdAt: T0 }
    },
    columnOrder: [COL_1, COL_2, COL_3],
    cardsById: {
      [CARD_1]: {
        id: CARD_1,
        boardId: BOARD_ID,
        columnId: COL_1,
        title: 'Draft pricing page',
        description: 'Initial draft',
        position: 'a0',
        descVersion: 0,
        createdBy: SID_ID,
        updatedBy: SID_ID,
        createdAt: T0,
        updatedAt: T0
      },
      [CARD_2]: {
        id: CARD_2,
        boardId: BOARD_ID,
        columnId: COL_1,
        title: 'Fix Safari redirect',
        description: '',
        position: 'a1',
        descVersion: 0,
        createdBy: SID_ID,
        updatedBy: SID_ID,
        createdAt: T0,
        updatedAt: T0
      },
      [CARD_3]: {
        id: CARD_3,
        boardId: BOARD_ID,
        columnId: COL_3,
        title: 'Interview users',
        description: 'Keep notes',
        position: 'a0',
        descVersion: 0,
        createdBy: MAYA_ID,
        updatedBy: MAYA_ID,
        createdAt: T0,
        updatedAt: T0
      }
    },
    cardOrderByColumn: {
      [COL_1]: [CARD_1, CARD_2],
      [COL_2]: [],
      [COL_3]: [CARD_3]
    }
  };
}

describe('boardReducer and BoardStore', () => {
  it('buffers out-of-order ops, triggers hello resync on gap, and ignores duplicates', () => {
    const store = new BoardStore();
    const sent: ClientMessage[] = [];
    store.attachSender((msg) => {
      sent.push(msg);
      return true;
    });

    store.dispatch({
      type: 'INIT_SNAPSHOT',
      state: makeSeedBoardState(),
      seq: 2
    });

    const env4: CommittedOpEnvelope = {
      seq: 4,
      opId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4',
      actorId: MAYA_ID,
      createdAt: T1,
      op: {
        type: 'card.create',
        cardId: CARD_4,
        columnId: COL_2,
        columnTitle: 'In progress',
        title: 'Card 4 after gap',
        description: '',
        position: 'a0',
        descVersion: 0
      }
    };

    store.handleServerMessage({ type: 'op', ...env4 });
    expect(store.getSnapshot().lastSeq).toBe(2);
    expect(store.getSnapshot().resyncing).toBe(true);
    expect(store.getSnapshot().view?.cardsById[CARD_4]).toBeUndefined();
    expect(sent).toEqual([{ type: 'hello', boardId: BOARD_ID, lastSeq: 2 }]);

    const env3: CommittedOpEnvelope = {
      seq: 3,
      opId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
      actorId: MAYA_ID,
      createdAt: T1,
      op: {
        type: 'card.update',
        cardId: CARD_1,
        columnId: COL_1,
        titleSnapshot: 'Draft pricing page',
        title: 'Draft pricing tiers',
        descVersion: 0
      }
    };

    store.handleServerMessage({ type: 'replay', ops: [env3], seq: 3 });

    expect(store.getSnapshot().lastSeq).toBe(4);
    expect(store.getSnapshot().resyncing).toBe(false);
    expect(store.getSnapshot().view?.cardsById[CARD_1]?.title).toBe('Draft pricing tiers');
    expect(store.getSnapshot().view?.cardsById[CARD_4]?.title).toBe('Card 4 after gap');

    const beforeDup = store.getSnapshot();
    store.handleServerMessage({ type: 'op', ...env4 });
    expect(store.getSnapshot().lastSeq).toBe(beforeDup.lastSeq);
    expect(store.getSnapshot().confirmed).toBe(beforeDup.confirmed);
  });

  it('rebases pending optimistic ops over remote ops and rolls back rejected ops', () => {
    const store = new BoardStore();
    store.attachSender(() => true);
    store.dispatch({ type: 'INIT_SNAPSHOT', state: makeSeedBoardState(), seq: 2 });

    const opMoveId = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
    store.submitOp(
      SID_ID,
      {
        type: 'card.move',
        cardId: CARD_1,
        toColumnId: COL_1,
        afterCardId: CARD_2,
        title: 'Draft pricing page'
      },
      opMoveId
    );
    expect(store.getSnapshot().view?.cardOrderByColumn[COL_1]).toEqual([CARD_2, CARD_1]);

    store.handleServerMessage({
      type: 'op',
      seq: 3,
      opId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
      actorId: MAYA_ID,
      createdAt: T1,
      op: {
        type: 'card.create',
        cardId: CARD_4,
        columnId: COL_1,
        columnTitle: 'To do',
        title: 'Urgent remote card',
        description: '',
        position: 'Zz',
        descVersion: 0
      }
    });

    expect(store.getSnapshot().view?.cardOrderByColumn[COL_1]).toEqual([CARD_4, CARD_2, CARD_1]);

    store.handleServerMessage({
      type: 'reject',
      opId: opMoveId,
      code: 'NOT_FOUND',
      message: "Couldn't move 'Draft pricing page'. Maya deleted it."
    });

    expect(store.getSnapshot().pending).toEqual([]);
    expect(store.getSnapshot().view?.cardOrderByColumn[COL_1]).toEqual([CARD_4, CARD_1, CARD_2]);
    expect(store.getSnapshot().lastNotice?.message).toBe(
      "Couldn't move 'Draft pricing page'. Maya deleted it."
    );
    expect(store.getSnapshot().lastAnnouncement).toBe(
      "Couldn't move 'Draft pricing page'. Maya deleted it."
    );
  });

  it('sets polite move announcement text on card.move enqueue', () => {
    const store = new BoardStore();
    store.attachSender(() => true);
    store.dispatch({ type: 'INIT_SNAPSHOT', state: makeSeedBoardState(), seq: 2 });

    store.submitOp(SID_ID, {
      type: 'card.move',
      cardId: CARD_1,
      toColumnId: COL_2,
      afterCardId: null,
      title: 'Draft pricing page'
    });

    expect(store.getSnapshot().lastAnnouncement).toBe(
      'Moved Draft pricing page to In progress, position 1 of 1.'
    );
    const html = renderToStaticMarkup(createElement(BoardAnnouncer, { store }));
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Moved Draft pricing page to In progress, position 1 of 1.');
  });

  it('handles stale description conflicts and preserves untouched column object references', () => {
    const store = new BoardStore();
    const sent: ClientMessage[] = [];
    store.attachSender((msg) => {
      sent.push(msg);
      return true;
    });
    store.dispatch({ type: 'INIT_SNAPSHOT', state: makeSeedBoardState(), seq: 2 });

    const beforeView = store.getSnapshot().view!;
    const col3Before = beforeView.columnsById[COL_3];
    const col3OrderBefore = beforeView.cardOrderByColumn[COL_3];
    const card3Before = beforeView.cardsById[CARD_3];

    store.handleServerMessage({
      type: 'op',
      seq: 3,
      opId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
      actorId: MAYA_ID,
      createdAt: T1,
      op: {
        type: 'card.move',
        cardId: CARD_1,
        title: 'Draft pricing page',
        fromColumnId: COL_1,
        fromColumnTitle: 'To do',
        toColumnId: COL_2,
        toColumnTitle: 'In progress',
        afterCardId: null,
        position: 'a0'
      }
    });

    const afterMoveView = store.getSnapshot().view!;
    expect(afterMoveView.columnsById[COL_3]).toBe(col3Before);
    expect(afterMoveView.cardOrderByColumn[COL_3]).toBe(col3OrderBefore);
    expect(afterMoveView.cardsById[CARD_3]).toBe(card3Before);
    expect(afterMoveView.cardOrderByColumn[COL_2]).toEqual([CARD_1]);

    const editOpId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2';
    store.submitOp(
      SID_ID,
      {
        type: 'card.update',
        cardId: CARD_1,
        description: 'Sid version',
        baseDescVersion: 0,
        titleSnapshot: 'Draft pricing page'
      },
      editOpId
    );
    expect(store.getSnapshot().view?.cardsById[CARD_1]?.description).toBe('Sid version');

    store.handleServerMessage({
      type: 'reject',
      opId: editOpId,
      code: 'CONFLICT',
      message: 'Maya changed this description while you were editing. Keep yours or use theirs.',
      latest: {
        description: 'Maya saved first',
        descVersion: 1
      }
    });

    expect(store.getSnapshot().view?.cardsById[CARD_1]?.description).toBe('Initial draft');
    expect(store.getSnapshot().descriptionConflict).toEqual({
      opId: editOpId,
      cardId: CARD_1,
      attemptedDescription: 'Sid version',
      latestDescription: 'Maya saved first',
      latestDescVersion: 1,
      conflictMessage:
        'Maya changed this description while you were editing. Keep yours or use theirs.'
    });
  });

  it('merges committed ops into loaded activity items cleanly', () => {
    let state = boardReducer(INITIAL_BOARD_STORE_STATE, {
      type: 'INIT_SNAPSHOT',
      state: makeSeedBoardState(),
      seq: 2
    });
    state = boardReducer(state, {
      type: 'SET_ACTIVITY_PAGE',
      items: [],
      nextBeforeSeq: null,
      append: false
    });
    state = boardReducer(state, {
      type: 'RECEIVE_OP',
      envelope: {
        seq: 3,
        opId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
        actorId: MAYA_ID,
        createdAt: T1,
        op: {
          type: 'card.move',
          cardId: CARD_1,
          title: 'Draft pricing page',
          fromColumnId: COL_1,
          fromColumnTitle: 'To do',
          toColumnId: COL_2,
          toColumnTitle: 'In progress',
          afterCardId: null,
          position: 'a0'
        }
      }
    });

    expect(state.activityItems).toHaveLength(1);
    const first = state.activityItems[0] as ActivityItem;
    expect(first.actorDisplayName).toBe('Maya');
    expect(formatActivityText(first)).toBe(
      'Maya moved "Draft pricing page" from To do to In progress'
    );
  });

  it('adds new members and applies role updates or removals via RECEIVE_MEMBER', () => {
    const thirdUserId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    let state = boardReducer(INITIAL_BOARD_STORE_STATE, {
      type: 'INIT_SNAPSHOT',
      state: makeSeedBoardState(),
      seq: 2
    });

    state = boardReducer(state, {
      type: 'RECEIVE_MEMBER',
      message: {
        type: 'member',
        userId: thirdUserId,
        role: 'editor',
        displayName: 'Nadia Chen',
        markerIndex: 2
      }
    });
    expect(state.view?.members.find((m) => m.userId === thirdUserId)).toMatchObject({
      displayName: 'Nadia Chen',
      role: 'editor',
      markerIndex: 2
    });

    state = boardReducer(state, {
      type: 'RECEIVE_MEMBER',
      message: {
        type: 'member',
        userId: thirdUserId,
        role: 'viewer'
      }
    });
    expect(state.view?.members.find((m) => m.userId === thirdUserId)?.role).toBe('viewer');

    state = boardReducer(state, {
      type: 'RECEIVE_MEMBER',
      message: {
        type: 'member',
        userId: thirdUserId,
        removed: true
      }
    });
    expect(state.view?.members.find((m) => m.userId === thirdUserId)).toBeUndefined();
  });

  it('tracks remote editing, remote drag column references, move highlights, and MemberMarker states', () => {
    const store = new BoardStore();
    store.attachSender(() => true);
    store.dispatch({
      type: 'INIT_SNAPSHOT',
      state: makeSeedBoardState(),
      seq: 2,
      currentUserId: SID_ID
    });

    store.handleServerMessage({
      type: 'presence',
      members: [
        {
          userId: SID_ID,
          online: true,
          editingCardId: CARD_2,
          drag: { cardId: CARD_2, columnId: COL_1, afterCardId: null }
        },
        {
          userId: MAYA_ID,
          online: true,
          editingCardId: CARD_1,
          drag: { cardId: CARD_1, columnId: COL_2, afterCardId: null }
        }
      ]
    });

    let snap = store.getSnapshot();
    expect(snap.ephemeral.editingUserByCardId[CARD_1]).toBe(MAYA_ID);
    expect(snap.ephemeral.editingUserByCardId[CARD_2]).toBeUndefined();
    expect(snap.ephemeral.draggedByCardId[CARD_1]).toBe(MAYA_ID);
    expect(snap.ephemeral.draggedByCardId[CARD_2]).toBeUndefined();

    const col2DragRef = snap.ephemeral.remoteDragByColumn[COL_2];
    expect(col2DragRef).toEqual({ actorId: MAYA_ID, cardId: CARD_1, afterCardId: null });
    expect(snap.ephemeral.remoteDragByColumn[COL_3]).toBeUndefined();

    store.handleServerMessage({
      type: 'presence',
      members: [
        {
          userId: MAYA_ID,
          online: true,
          editingCardId: null,
          drag: { cardId: CARD_1, columnId: COL_2, afterCardId: null }
        }
      ]
    });
    snap = store.getSnapshot();
    expect(snap.ephemeral.editingUserByCardId[CARD_1]).toBeUndefined();
    expect(snap.ephemeral.remoteDragByColumn[COL_2]).toBe(col2DragRef);

    store.handleServerMessage({
      type: 'presence',
      members: [{ userId: MAYA_ID, online: false, editingCardId: null, drag: null }]
    });
    snap = store.getSnapshot();
    expect(snap.ephemeral.draggedByCardId[CARD_1]).toBeUndefined();
    expect(snap.ephemeral.remoteDragByColumn[COL_2]).toBeUndefined();

    store.handleServerMessage({
      type: 'op',
      seq: 3,
      opId: 'ffffffff-1111-4111-8111-fffffffffff1',
      actorId: MAYA_ID,
      createdAt: T1,
      op: {
        type: 'card.move',
        cardId: CARD_1,
        title: 'Draft pricing page',
        fromColumnId: COL_1,
        fromColumnTitle: 'To do',
        toColumnId: COL_2,
        toColumnTitle: 'In progress',
        afterCardId: null,
        position: 'a0'
      }
    });
    expect(store.getSnapshot().remoteMoveHighlights[CARD_1]).toEqual({
      actorId: MAYA_ID,
      seq: 3
    });

    const localMoveOpId = 'ffffffff-1111-4111-8111-fffffffffff2';
    store.submitOp(
      SID_ID,
      {
        type: 'card.move',
        cardId: CARD_2,
        toColumnId: COL_3,
        afterCardId: null,
        title: 'Fix Safari redirect'
      },
      localMoveOpId
    );
    store.handleServerMessage({
      type: 'op',
      seq: 4,
      opId: localMoveOpId,
      actorId: SID_ID,
      createdAt: T1,
      op: {
        type: 'card.move',
        cardId: CARD_2,
        title: 'Fix Safari redirect',
        fromColumnId: COL_1,
        fromColumnTitle: 'To do',
        toColumnId: COL_3,
        toColumnTitle: 'Review',
        afterCardId: null,
        position: 'Zz'
      }
    });
    expect(store.getSnapshot().remoteMoveHighlights[CARD_2]).toBeUndefined();

    const solidBotHtml = renderToStaticMarkup(
      createElement(MemberMarker, {
        markerIndex: 1,
        online: true,
        name: 'Maya (bot)',
        showName: true
      })
    );
    expect(solidBotHtml).toContain('Maya (bot)');
    expect(solidBotHtml).toContain('fill="#E3A008"');

    const offlineHtml = renderToStaticMarkup(
      createElement(MemberMarker, {
        markerIndex: 1,
        online: false,
        name: 'Maya (bot)'
      })
    );
    expect(offlineHtml).toContain('fill="var(--bg-sheet)"');
    expect(offlineHtml).toContain('stroke="#E3A008"');
    expect(offlineHtml).toContain('Maya (bot) (offline)');
  });

  it('announces remote card and column moves cleanly while keeping onlineUserSet reference stable', () => {
    const store = new BoardStore();
    store.dispatch({
      type: 'INIT_SNAPSHOT',
      state: makeSeedBoardState(),
      seq: 2,
      currentUserId: SID_ID
    });

    store.handleServerMessage({
      type: 'presence',
      members: [
        { userId: SID_ID, online: true, editingCardId: null, drag: null },
        { userId: MAYA_ID, online: true, editingCardId: null, drag: null }
      ]
    });
    const firstOnlineSet = store.getSnapshot().ephemeral.onlineUserSet;

    store.handleServerMessage({
      type: 'presence',
      members: [
        { userId: SID_ID, online: true, editingCardId: null, drag: null },
        { userId: MAYA_ID, online: true, editingCardId: CARD_1, drag: null }
      ]
    });
    expect(store.getSnapshot().ephemeral.onlineUserSet).toBe(firstOnlineSet);

    const prevEphemeral = store.getSnapshot().ephemeral;
    store.handleServerMessage({
      type: 'presence',
      members: [
        { userId: SID_ID, online: true, editingCardId: null, drag: null },
        { userId: MAYA_ID, online: true, editingCardId: CARD_1, drag: null }
      ]
    });
    expect(store.getSnapshot().ephemeral).toBe(prevEphemeral);

    store.handleServerMessage({
      type: 'op',
      seq: 3,
      opId: 'ffffffff-1111-4111-8111-fffffffffff8',
      actorId: MAYA_ID,
      createdAt: T1,
      op: {
        type: 'card.move',
        cardId: CARD_1,
        title: 'Draft pricing page',
        fromColumnId: COL_1,
        fromColumnTitle: 'To do',
        toColumnId: COL_3,
        toColumnTitle: 'Review',
        afterCardId: CARD_3,
        position: 'a1'
      }
    });
    expect(store.getSnapshot().lastAnnouncement).toBe(
      'Maya moved Draft pricing page to Review, position 2 of 2.'
    );

    store.handleServerMessage({
      type: 'op',
      seq: 4,
      opId: 'ffffffff-1111-4111-8111-fffffffffff9',
      actorId: MAYA_ID,
      createdAt: T1,
      op: {
        type: 'column.move',
        columnId: COL_3,
        title: 'Review',
        afterColumnId: null,
        position: 'Zz'
      }
    });
    expect(store.getSnapshot().lastAnnouncement).toBe(
      'Maya moved column Review to position 1 of 3.'
    );
  });

  it('applies single card ops into a 500-card column in O(log n) under 16ms', () => {
    const seed = makeSeedBoardState();
    const cardsById: BoardState['cardsById'] = {};
    const order: string[] = [];
    for (let i = 0; i < 500; i += 1) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      order.push(id);
      cardsById[id] = {
        id,
        boardId: BOARD_ID,
        columnId: COL_1,
        title: `Card ${i}`,
        description: '',
        position: `a${String(i).padStart(4, '0')}`,
        descVersion: 0,
        createdBy: SID_ID,
        updatedBy: SID_ID,
        createdAt: T0,
        updatedAt: T0
      };
    }
    const largeBoard: BoardState = {
      ...seed,
      cardsById,
      cardOrderByColumn: {
        [COL_1]: order,
        [COL_2]: [],
        [COL_3]: []
      }
    };
    const store = new BoardStore();
    store.dispatch({
      type: 'INIT_SNAPSHOT',
      state: largeBoard,
      seq: 500,
      currentUserId: SID_ID
    });

    const t0 = performance.now();
    store.handleServerMessage({
      type: 'op',
      seq: 501,
      opId: 'ffffffff-1111-4111-8111-fffffffffff7',
      actorId: MAYA_ID,
      createdAt: T1,
      op: {
        type: 'card.move',
        cardId: order[499]!,
        title: 'Card 499',
        fromColumnId: COL_1,
        fromColumnTitle: 'To do',
        toColumnId: COL_1,
        toColumnTitle: 'To do',
        afterCardId: null,
        position: 'Zz'
      }
    });
    const elapsedMs = performance.now() - t0;
    const afterOrder = store.getSnapshot().view!.cardOrderByColumn[COL_1]!;
    expect(afterOrder).toHaveLength(500);
    expect(afterOrder[0]).toBe(order[499]);
    expect(elapsedMs).toBeLessThan(16);
  });
});
