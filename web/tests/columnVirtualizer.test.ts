import { describe, expect, it } from 'vitest';
import {
  computeVirtualWindow,
  VIRTUALIZE_CARD_THRESHOLD
} from '../src/lib/columnVirtualizer';

describe('computeVirtualWindow', () => {
  it('disables virtualization at or below threshold', () => {
    const ids = Array.from({ length: VIRTUALIZE_CARD_THRESHOLD }, (_, idx) => `card-${idx}`);
    const result = computeVirtualWindow({
      itemIds: ids,
      scrollTop: 0,
      viewportHeight: 600,
      getEstimatedHeight: () => 100
    });

    expect(result).toEqual({
      virtualized: false,
      startIndex: 0,
      endIndex: VIRTUALIZE_CARD_THRESHOLD - 1,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      totalHeight: 0
    });
  });

  it('virtualizes 500 cards across top, middle, and bottom scroll offsets with exact height sum', () => {
    const ids = Array.from({ length: 500 }, (_, idx) => `card-${idx}`);
    const heightFor = (id: string) => {
      const n = Number(id.slice('card-'.length));
      return n % 2 === 0 ? 120 : 90;
    };
    const exactTotal = ids.reduce((sum, id) => sum + heightFor(id), 0);

    const topWin = computeVirtualWindow({
      itemIds: ids,
      scrollTop: 0,
      viewportHeight: 600,
      getEstimatedHeight: heightFor,
      overscan: 4
    });
    expect(topWin.virtualized).toBe(true);
    expect(topWin.startIndex).toBe(0);
    expect(topWin.endIndex).toBeLessThan(20);
    expect(topWin.topSpacerPx).toBe(0);
    expect(topWin.bottomSpacerPx).toBeGreaterThan(45000);
    expect(topWin.totalHeight).toBe(exactTotal);

    const midWin = computeVirtualWindow({
      itemIds: ids,
      scrollTop: 24000,
      viewportHeight: 600,
      getEstimatedHeight: heightFor,
      overscan: 4
    });
    expect(midWin.startIndex).toBeGreaterThan(200);
    expect(midWin.endIndex - midWin.startIndex).toBeLessThan(20);
    const midRenderedHeight = ids
      .slice(midWin.startIndex, midWin.endIndex + 1)
      .reduce((sum, id) => sum + heightFor(id), 0);
    expect(midWin.topSpacerPx + midRenderedHeight + midWin.bottomSpacerPx).toBe(exactTotal);

    const bottomWin = computeVirtualWindow({
      itemIds: ids,
      scrollTop: exactTotal - 600,
      viewportHeight: 600,
      getEstimatedHeight: heightFor,
      overscan: 4
    });
    expect(bottomWin.endIndex).toBe(499);
    expect(bottomWin.bottomSpacerPx).toBe(0);
    expect(bottomWin.topSpacerPx).toBeGreaterThan(45000);
  });
});
