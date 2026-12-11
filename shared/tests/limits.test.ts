import { describe, expect, it } from 'vitest';
import {
  MAX_BOARD_TITLE_LENGTH,
  MAX_CARD_DESCRIPTION_LENGTH,
  MAX_CARD_TITLE_LENGTH,
  MAX_CARDS_PER_BOARD,
  MAX_CARDS_PER_COLUMN,
  MAX_COLUMN_TITLE_LENGTH,
  MAX_COLUMNS_PER_BOARD,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_MARKER_INDEX,
  MAX_MEMBERS_PER_BOARD,
  MAX_REPLAY_OPS,
  MAX_WS_MESSAGE_BYTES,
  MIN_MARKER_INDEX
} from '../src/limits.js';

describe('limits', () => {
  it('defines spec-compliant board, schema, and protocol limits', () => {
    expect(MAX_COLUMNS_PER_BOARD).toBe(12);
    expect(MAX_CARDS_PER_COLUMN).toBe(500);
    expect(MAX_CARDS_PER_BOARD).toBe(2000);
    expect(MAX_MEMBERS_PER_BOARD).toBe(6);
    expect(MIN_MARKER_INDEX).toBe(0);
    expect(MAX_MARKER_INDEX).toBe(5);
    expect(MAX_WS_MESSAGE_BYTES).toBe(16384);
    expect(MAX_REPLAY_OPS).toBe(1000);
    expect(MAX_DISPLAY_NAME_LENGTH).toBe(40);
    expect(MAX_BOARD_TITLE_LENGTH).toBe(80);
    expect(MAX_COLUMN_TITLE_LENGTH).toBe(60);
    expect(MAX_CARD_TITLE_LENGTH).toBe(200);
    expect(MAX_CARD_DESCRIPTION_LENGTH).toBe(10000);
  });
});
