import { describe, expect, it } from 'vitest';
import {
  boardStateSchema,
  clientMessageSchema,
  serverMessageSchema
} from '../src/index.js';

const BOARD_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const COL_ID = '33333333-3333-4333-8333-333333333333';
const CARD_ID = '44444444-4444-4444-8444-444444444444';
const OP_ID = '55555555-5555-4555-8555-555555555555';
const NOW = '2026-12-11T12:00:00.000Z';

describe('clientMessageSchema', () => {
  it('accepts all valid client WebSocket messages', () => {
    expect(
      clientMessageSchema.parse({
        type: 'hello',
        boardId: BOARD_ID,
        lastSeq: 0
      })
    ).toEqual({
      type: 'hello',
      boardId: BOARD_ID,
      lastSeq: 0
    });

    expect(
      clientMessageSchema.parse({
        type: 'op',
        opId: OP_ID,
        op: {
          type: 'card.move',
          cardId: CARD_ID,
          toColumnId: COL_ID,
          afterCardId: null
        }
      })
    ).toEqual({
      type: 'op',
      opId: OP_ID,
      op: {
        type: 'card.move',
        cardId: CARD_ID,
        toColumnId: COL_ID,
        afterCardId: null
      }
    });

    expect(
      clientMessageSchema.parse({
        type: 'presence',
        editingCardId: CARD_ID,
        drag: {
          cardId: CARD_ID,
          columnId: COL_ID,
          afterCardId: null
        }
      })
    ).toEqual({
      type: 'presence',
      editingCardId: CARD_ID,
      drag: {
        cardId: CARD_ID,
        columnId: COL_ID,
        afterCardId: null
      }
    });

    expect(clientMessageSchema.parse({ type: 'ping' })).toEqual({ type: 'ping' });
  });

  it('rejects malformed or unknown client WebSocket messages', () => {
    expect(() =>
      clientMessageSchema.parse({
        type: 'hello',
        boardId: BOARD_ID,
        lastSeq: -1
      })
    ).toThrow();

    expect(() =>
      clientMessageSchema.parse({
        type: 'ping',
        extra: true
      })
    ).toThrow();

    expect(() =>
      clientMessageSchema.parse({
        type: 'presence',
        drag: {
          cardId: 'bad-id',
          columnId: COL_ID,
          afterCardId: null
        }
      })
    ).toThrow();

    expect(() =>
      clientMessageSchema.parse({
        type: 'unknown'
      })
    ).toThrow();
  });
});

describe('serverMessageSchema', () => {
  const sampleState = {
    board: {
      id: BOARD_ID,
      title: 'Sprint board',
      ownerId: USER_ID,
      seq: 1,
      createdAt: NOW
    },
    members: [
      {
        userId: USER_ID,
        displayName: 'Sid',
        role: 'owner',
        markerIndex: 0,
        joinedAt: NOW
      }
    ],
    columnsById: {
      [COL_ID]: {
        id: COL_ID,
        boardId: BOARD_ID,
        title: 'To do',
        position: 'a0',
        createdAt: NOW
      }
    },
    columnOrder: [COL_ID],
    cardsById: {
      [CARD_ID]: {
        id: CARD_ID,
        boardId: BOARD_ID,
        columnId: COL_ID,
        title: 'Interview 3 users',
        description: '',
        position: 'a0',
        descVersion: 0,
        createdBy: USER_ID,
        updatedBy: USER_ID,
        createdAt: NOW,
        updatedAt: NOW
      }
    },
    cardOrderByColumn: {
      [COL_ID]: [CARD_ID]
    }
  };

  it('accepts all valid server WebSocket messages', () => {
    const committedOp = {
      type: 'card.delete' as const,
      cardId: CARD_ID,
      columnId: COL_ID,
      columnTitle: 'To do',
      title: 'Interview 3 users'
    };

    const messages = [
      {
        type: 'replay',
        ops: [
          {
            seq: 1,
            opId: OP_ID,
            actorId: USER_ID,
            op: committedOp,
            createdAt: NOW
          }
        ],
        seq: 1
      },
      {
        type: 'snapshot',
        state: sampleState,
        seq: 1
      },
      {
        type: 'op',
        seq: 1,
        opId: OP_ID,
        actorId: USER_ID,
        op: committedOp
      },
      {
        type: 'reject',
        opId: OP_ID,
        code: 'CONFLICT',
        message: 'Description changed',
        latest: {
          description: 'Latest text',
          descVersion: 2
        }
      },
      {
        type: 'presence',
        members: [
          {
            userId: USER_ID,
            online: true,
            editingCardId: null,
            drag: null
          }
        ]
      },
      {
        type: 'member',
        userId: USER_ID,
        role: 'editor'
      },
      {
        type: 'member',
        userId: USER_ID,
        removed: true
      },
      {
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: 'Invalid message payload'
      },
      {
        type: 'pong'
      }
    ];

    for (const msg of messages) {
      expect(serverMessageSchema.parse(msg)).toEqual(msg);
    }

    expect(boardStateSchema.parse(sampleState)).toEqual(sampleState);
  });

  it('rejects invalid server messages and out-of-range marker indexes', () => {
    expect(() =>
      serverMessageSchema.parse({
        type: 'snapshot',
        seq: 1,
        state: {
          ...sampleState,
          members: [
            {
              userId: USER_ID,
              displayName: 'Sid',
              role: 'owner',
              markerIndex: 6,
              joinedAt: NOW
            }
          ]
        }
      })
    ).toThrow();

    expect(() =>
      serverMessageSchema.parse({
        type: 'reject',
        opId: OP_ID,
        code: 'NOT_A_CODE',
        message: 'Bad'
      })
    ).toThrow();

    expect(() =>
      serverMessageSchema.parse({
        type: 'member',
        userId: USER_ID,
        removed: false
      })
    ).toThrow();

    expect(() =>
      serverMessageSchema.parse({
        type: 'error',
        code: 'INTERNAL_ERROR',
        message: ''
      })
    ).toThrow();
  });
});
