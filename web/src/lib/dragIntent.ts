import type { BoardState, DragPresence } from '@tandem/shared';

export const COLUMN_DROP_PREFIX = 'column-drop:';
export const COLUMN_SORT_PREFIX = 'column-sort:';

export function makeColumnDropId(columnId: string): string {
  return `${COLUMN_DROP_PREFIX}${columnId}`;
}

export function parseColumnDropId(droppableId: string): string | null {
  return droppableId.startsWith(COLUMN_DROP_PREFIX)
    ? droppableId.slice(COLUMN_DROP_PREFIX.length)
    : null;
}

export function makeColumnSortId(columnId: string): string {
  return `${COLUMN_SORT_PREFIX}${columnId}`;
}

export function parseColumnSortId(sortableId: string): string | null {
  return sortableId.startsWith(COLUMN_SORT_PREFIX)
    ? sortableId.slice(COLUMN_SORT_PREFIX.length)
    : null;
}

export interface VerticalBounds {
  top: number;
  height: number;
}

export interface ResolveCardDropInput {
  state: BoardState;
  activeCardId: string;
  overId: string;
  activeCenterY?: number | null;
  activeTop?: number | null;
  overRect?: VerticalBounds | null;
  firstCardTop?: number | null;
  isKeyboard?: boolean;
}

export function getCardCurrentAfterId(
  state: BoardState,
  cardId: string
): { columnId: string; afterCardId: string | null } | null {
  const card = state.cardsById[cardId];
  if (!card) {
    return null;
  }
  const order = state.cardOrderByColumn[card.columnId] ?? [];
  const index = order.indexOf(cardId);
  if (index === -1) {
    return { columnId: card.columnId, afterCardId: order[order.length - 1] ?? null };
  }
  return {
    columnId: card.columnId,
    afterCardId: index > 0 ? (order[index - 1] ?? null) : null
  };
}

export function resolveCardDropTarget(input: ResolveCardDropInput): DragPresence | null {
  const {
    state,
    activeCardId,
    overId,
    activeCenterY,
    activeTop,
    overRect,
    firstCardTop,
    isKeyboard
  } = input;
  const activeCard = state.cardsById[activeCardId];
  if (!activeCard) {
    return null;
  }

  const droppedColumnId = parseColumnDropId(overId);
  if (droppedColumnId !== null) {
    if (!state.columnsById[droppedColumnId]) {
      return null;
    }
    const targetIds = (state.cardOrderByColumn[droppedColumnId] ?? []).filter(
      (id) => id !== activeCardId
    );
    if (targetIds.length === 0) {
      return {
        cardId: activeCardId,
        columnId: droppedColumnId,
        afterCardId: null
      };
    }
    if (
      activeCenterY != null &&
      firstCardTop != null &&
      activeCenterY < firstCardTop
    ) {
      return {
        cardId: activeCardId,
        columnId: droppedColumnId,
        afterCardId: null
      };
    }
    return {
      cardId: activeCardId,
      columnId: droppedColumnId,
      afterCardId: targetIds[targetIds.length - 1] ?? null
    };
  }

  const overCard = state.cardsById[overId];
  if (!overCard) {
    return null;
  }

  const targetColumnId = overCard.columnId;
  const rawOrder = state.cardOrderByColumn[targetColumnId] ?? [];

  if (overId === activeCardId) {
    const current = getCardCurrentAfterId(state, activeCardId);
    return current
      ? {
          cardId: activeCardId,
          columnId: current.columnId,
          afterCardId: current.afterCardId
        }
      : null;
  }

  if (targetColumnId === activeCard.columnId) {
    const activeIndex = rawOrder.indexOf(activeCardId);
    const overIndex = rawOrder.indexOf(overId);
    if (activeIndex === -1 || overIndex === -1) {
      return null;
    }
    if (activeIndex < overIndex) {
      return {
        cardId: activeCardId,
        columnId: targetColumnId,
        afterCardId: overId
      };
    }
    return {
      cardId: activeCardId,
      columnId: targetColumnId,
      afterCardId: overIndex > 0 ? (rawOrder[overIndex - 1] ?? null) : null
    };
  }

  const siblings = rawOrder.filter((id) => id !== activeCardId);
  const overIndex = siblings.indexOf(overId);
  if (overIndex === -1) {
    return {
      cardId: activeCardId,
      columnId: targetColumnId,
      afterCardId: siblings[siblings.length - 1] ?? null
    };
  }

  const placeBeforeAtKeyboardTop =
    Boolean(isKeyboard) &&
    activeTop != null &&
    overRect != null &&
    Math.abs(activeTop - overRect.top) <= 4;

  const placeAfter =
    !placeBeforeAtKeyboardTop && activeCenterY != null && overRect != null
      ? activeCenterY > overRect.top + overRect.height / 2
      : false;

  if (placeAfter) {
    return {
      cardId: activeCardId,
      columnId: targetColumnId,
      afterCardId: overId
    };
  }

  return {
    cardId: activeCardId,
    columnId: targetColumnId,
    afterCardId: overIndex > 0 ? (siblings[overIndex - 1] ?? null) : null
  };
}

export function hasCardPositionChanged(
  state: BoardState,
  target: DragPresence | null
): boolean {
  if (!target) {
    return false;
  }
  const current = getCardCurrentAfterId(state, target.cardId);
  if (!current) {
    return false;
  }
  return current.columnId !== target.columnId || current.afterCardId !== target.afterCardId;
}

export function resolveColumnDropAfterId(
  columnOrder: readonly string[],
  activeColumnId: string,
  overColumnId: string
): { columnId: string; afterColumnId: string | null } | null {
  const activeIndex = columnOrder.indexOf(activeColumnId);
  const overIndex = columnOrder.indexOf(overColumnId);
  if (activeIndex === -1 || overIndex === -1 || activeIndex === overIndex) {
    return null;
  }
  if (activeIndex < overIndex) {
    return {
      columnId: activeColumnId,
      afterColumnId: overColumnId
    };
  }
  return {
    columnId: activeColumnId,
    afterColumnId: overIndex > 0 ? (columnOrder[overIndex - 1] ?? null) : null
  };
}

export function computeDropSlotIndex(
  cardIds: readonly string[],
  draggedCardId: string | null,
  afterCardId: string | null
): number {
  const withoutDragged = draggedCardId
    ? cardIds.filter((id) => id !== draggedCardId)
    : cardIds;

  if (afterCardId === null) {
    return 0;
  }
  const anchorIndex = withoutDragged.indexOf(afterCardId);
  if (anchorIndex === -1) {
    return withoutDragged.length;
  }
  return anchorIndex + 1;
}

export function formatMoveAnnouncement(
  cardTitle: string,
  columnTitle: string,
  positionIndex: number,
  totalInColumn: number
): string {
  const boundedTotal = Math.max(1, totalInColumn);
  const ordinal = Math.min(Math.max(1, positionIndex + 1), boundedTotal);
  return `Moved ${cardTitle} to ${columnTitle}, position ${ordinal} of ${boundedTotal}.`;
}
