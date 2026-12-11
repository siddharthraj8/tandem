import { describe, expect, it } from 'vitest';
import { MAX_POSITION_KEY_LENGTH } from '../src/limits.js';
import {
  comparePositionKeys,
  computeInsertPosition,
  generatePositionKey,
  sortOrderedItems,
  type OrderedItem
} from '../src/ordering.js';

describe('ordering utility', () => {
  it('supports inserting at top, between items, at end, and missing anchor fallback to end', () => {
    const first = computeInsertPosition([], 'card-1', undefined);
    expect(first.rebalanced).toBeNull();
    let items: OrderedItem[] = [{ id: 'card-1', position: first.position }];

    const endInsert = computeInsertPosition(items, 'card-2', undefined);
    expect(endInsert.rebalanced).toBeNull();
    expect(comparePositionKeys(items[0]!.position, endInsert.position)).toBeLessThan(0);
    items = sortOrderedItems([...items, { id: 'card-2', position: endInsert.position }]);

    const topInsert = computeInsertPosition(items, 'card-0', null);
    expect(topInsert.rebalanced).toBeNull();
    expect(comparePositionKeys(topInsert.position, items[0]!.position)).toBeLessThan(0);
    items = sortOrderedItems([...items, { id: 'card-0', position: topInsert.position }]);

    const betweenInsert = computeInsertPosition(items, 'card-mid', 'card-0');
    expect(betweenInsert.rebalanced).toBeNull();
    expect(comparePositionKeys(items[0]!.position, betweenInsert.position)).toBeLessThan(0);
    expect(comparePositionKeys(betweenInsert.position, items[1]!.position)).toBeLessThan(0);
    items = sortOrderedItems([...items, { id: 'card-mid', position: betweenInsert.position }]);

    const missingAnchorInsert = computeInsertPosition(items, 'card-last', 'nonexistent-id');
    expect(missingAnchorInsert.rebalanced).toBeNull();
    expect(
      comparePositionKeys(items[items.length - 1]!.position, missingAnchorInsert.position)
    ).toBeLessThan(0);

    items = sortOrderedItems([...items, { id: 'card-last', position: missingAnchorInsert.position }]);
    expect(items.map((item) => item.id)).toEqual([
      'card-0',
      'card-mid',
      'card-1',
      'card-2',
      'card-last'
    ]);
  });

  it('keeps keys strictly ordered and bounded after 1000 consecutive insertions at the same spot', () => {
    const kStart = generatePositionKey(null, null);
    const kEnd = generatePositionKey(kStart, null);
    let items: OrderedItem[] = [
      { id: 'anchor-start', position: kStart },
      { id: 'anchor-end', position: kEnd }
    ];

    let rebalanceCount = 0;

    for (let i = 0; i < 1000; i += 1) {
      const id = `item-${String(i).padStart(4, '0')}`;
      const computed = computeInsertPosition(items, id, 'anchor-start');
      if (computed.rebalanced) {
        rebalanceCount += 1;
        items = computed.rebalanced;
      } else {
        items = sortOrderedItems([...items, { id, position: computed.position }]);
      }
    }

    expect(rebalanceCount).toBeGreaterThan(0);
    expect(items).toHaveLength(1002);
    expect(items[0]!.id).toBe('anchor-start');
    expect(items[items.length - 1]!.id).toBe('anchor-end');

    const uniquePositions = new Set(items.map((item) => item.position));
    expect(uniquePositions.size).toBe(1002);

    for (let i = 0; i < items.length; i += 1) {
      expect(items[i]!.position.length).toBeLessThanOrEqual(MAX_POSITION_KEY_LENGTH);
      if (i > 0) {
        expect(comparePositionKeys(items[i - 1]!.position, items[i]!.position)).toBeLessThan(0);
      }
    }
  });
});
