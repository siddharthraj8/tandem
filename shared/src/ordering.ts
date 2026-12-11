import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import { MAX_POSITION_KEY_LENGTH } from './limits.js';

export interface OrderedItem {
  id: string;
  position: string;
}

export interface RebalancedPosition {
  id: string;
  position: string;
}

export interface ComputedInsertPosition {
  position: string;
  rebalanced: RebalancedPosition[] | null;
}

export function comparePositionKeys(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

export function compareOrderedItems(a: OrderedItem, b: OrderedItem): number {
  const posDiff = comparePositionKeys(a.position, b.position);
  if (posDiff !== 0) {
    return posDiff;
  }
  if (a.id < b.id) {
    return -1;
  }
  if (a.id > b.id) {
    return 1;
  }
  return 0;
}

export function sortOrderedItems<T extends OrderedItem>(items: readonly T[]): T[] {
  return [...items].sort(compareOrderedItems);
}

export function generatePositionKey(prev: string | null, next: string | null): string {
  return generateKeyBetween(prev, next);
}

export function generateRebalancedKeys(count: number): string[] {
  if (count <= 0) {
    return [];
  }
  return generateNKeysBetween(null, null, count);
}

export function computeInsertPosition(
  orderedItems: readonly OrderedItem[],
  targetId: string,
  afterId: string | null | undefined,
  maxKeyLength: number = MAX_POSITION_KEY_LENGTH
): ComputedInsertPosition {
  const siblings = orderedItems.filter((item) => item.id !== targetId);

  let insertIndex: number;
  if (afterId === null) {
    insertIndex = 0;
  } else if (afterId === undefined) {
    insertIndex = siblings.length;
  } else {
    const anchorIndex = siblings.findIndex((item) => item.id === afterId);
    insertIndex = anchorIndex === -1 ? siblings.length : anchorIndex + 1;
  }

  const prev = insertIndex > 0 ? (siblings[insertIndex - 1]?.position ?? null) : null;
  const next = insertIndex < siblings.length ? (siblings[insertIndex]?.position ?? null) : null;

  const canGenerateDirectly = prev === null || next === null || prev < next;
  const candidate = canGenerateDirectly ? generateKeyBetween(prev, next) : null;

  if (candidate !== null && candidate.length <= maxKeyLength) {
    return {
      position: candidate,
      rebalanced: null
    };
  }

  const reorderedIds = [
    ...siblings.slice(0, insertIndex).map((item) => item.id),
    targetId,
    ...siblings.slice(insertIndex).map((item) => item.id)
  ];
  const freshKeys = generateRebalancedKeys(reorderedIds.length);
  const rebalanced = reorderedIds.map((id, idx) => ({
    id,
    position: freshKeys[idx]!
  }));

  return {
    position: freshKeys[insertIndex]!,
    rebalanced
  };
}
