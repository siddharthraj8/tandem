export const VIRTUALIZE_CARD_THRESHOLD = 50;
export const DEFAULT_CARD_OUTER_HEIGHT = 104;
export const CARD_WITH_DESC_OUTER_HEIGHT = 124;
export const CARD_NO_DESC_OUTER_HEIGHT = 90;
export const VIRTUAL_OVERSCAN = 6;

export interface VirtualWindowInput {
  itemIds: readonly string[];
  scrollTop: number;
  viewportHeight: number;
  getEstimatedHeight: (cardId: string) => number;
  overscan?: number;
  threshold?: number;
}

export interface VirtualWindowResult {
  virtualized: boolean;
  startIndex: number;
  endIndex: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
  totalHeight: number;
}

export function computeVirtualWindow(input: VirtualWindowInput): VirtualWindowResult {
  const {
    itemIds,
    scrollTop,
    viewportHeight,
    getEstimatedHeight,
    overscan = VIRTUAL_OVERSCAN,
    threshold = VIRTUALIZE_CARD_THRESHOLD
  } = input;

  const count = itemIds.length;
  if (count === 0) {
    return {
      virtualized: false,
      startIndex: 0,
      endIndex: -1,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      totalHeight: 0
    };
  }

  if (count <= threshold) {
    return {
      virtualized: false,
      startIndex: 0,
      endIndex: count - 1,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      totalHeight: 0
    };
  }

  const offsets = new Float64Array(count + 1);
  offsets[0] = 0;
  for (let i = 0; i < count; i += 1) {
    const measured = getEstimatedHeight(itemIds[i]!);
    offsets[i + 1] = offsets[i]! + (measured > 0 ? measured : DEFAULT_CARD_OUTER_HEIGHT);
  }

  const totalHeight = offsets[count]!;
  const safeViewport = Math.max(1, viewportHeight);
  const maxScroll = Math.max(0, totalHeight - 1);
  const topEdge = Math.max(0, Math.min(scrollTop, maxScroll));
  const bottomEdge = Math.min(totalHeight, topEdge + safeViewport);

  let low = 0;
  let high = count - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (offsets[mid + 1]! <= topEdge) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  const firstVisible = low;

  low = firstVisible;
  high = count - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (offsets[mid + 1]! < bottomEdge) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  const lastVisible = low;

  const startIndex = Math.max(0, firstVisible - overscan);
  const endIndex = Math.min(count - 1, lastVisible + overscan);
  const topSpacerPx = offsets[startIndex]!;
  const bottomSpacerPx = Math.max(0, totalHeight - offsets[endIndex + 1]!);

  return {
    virtualized: true,
    startIndex,
    endIndex,
    topSpacerPx,
    bottomSpacerPx,
    totalHeight
  };
}
