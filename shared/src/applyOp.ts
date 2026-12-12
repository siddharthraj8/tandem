import type { BoardState, CardState, ColumnState, CommittedOpEnvelope } from './messages.js';
import type { ClientOp, CommittedOp } from './ops.js';
import {
  compareOrderedItems,
  computeInsertPosition,
  sortOrderedItems,
  type RebalancedPosition
} from './ordering.js';

export interface OptimisticOpInput {
  actorId: string;
  op: ClientOp;
  createdAt?: string;
}

function applyColumnRebalance(
  columnsById: Record<string, ColumnState>,
  rebalanced?: readonly RebalancedPosition[]
): void {
  if (!rebalanced) {
    return;
  }
  for (const entry of rebalanced) {
    const existing = columnsById[entry.id];
    if (existing) {
      columnsById[entry.id] = {
        ...existing,
        position: entry.position
      };
    }
  }
}

function applyCardRebalance(
  cardsById: Record<string, CardState>,
  rebalanced?: readonly RebalancedPosition[]
): void {
  if (!rebalanced) {
    return;
  }
  for (const entry of rebalanced) {
    const existing = cardsById[entry.id];
    if (existing) {
      cardsById[entry.id] = {
        ...existing,
        position: entry.position
      };
    }
  }
}

function computeColumnOrder(columnsById: Record<string, ColumnState>): string[] {
  return sortOrderedItems(Object.values(columnsById)).map((col) => col.id);
}

function computeColumnCardOrder(
  cardsById: Record<string, CardState>,
  columnId: string
): string[] {
  const columnCards = Object.values(cardsById).filter((card) => card.columnId === columnId);
  return sortOrderedItems(columnCards).map((card) => card.id);
}

function insertSortedCardId(
  existingOrder: readonly string[],
  cardsById: Record<string, CardState>,
  targetCard: CardState
): string[] {
  const filtered = existingOrder.includes(targetCard.id)
    ? existingOrder.filter((id) => id !== targetCard.id)
    : existingOrder;
  let low = 0;
  let high = filtered.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    const midCard = cardsById[filtered[mid]!];
    if (!midCard || compareOrderedItems(midCard, targetCard) <= 0) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  const next = filtered.slice();
  next.splice(low, 0, targetCard.id);
  return next;
}

function applyResolvedOp(
  state: BoardState,
  actorId: string,
  timestamp: string,
  nextSeq: number,
  op: CommittedOp
): BoardState {
  const nextBoard = {
    ...state.board,
    seq: nextSeq
  };

  switch (op.type) {
    case 'column.create': {
      const nextColumnsById: Record<string, ColumnState> = {
        ...state.columnsById,
        [op.columnId]: {
          id: op.columnId,
          boardId: state.board.id,
          title: op.title,
          position: op.position,
          createdAt: timestamp
        }
      };
      applyColumnRebalance(nextColumnsById, op.rebalanced);
      return {
        ...state,
        board: nextBoard,
        columnsById: nextColumnsById,
        columnOrder: computeColumnOrder(nextColumnsById),
        cardOrderByColumn: {
          ...state.cardOrderByColumn,
          [op.columnId]: state.cardOrderByColumn[op.columnId] ?? []
        }
      };
    }

    case 'column.rename': {
      const existing = state.columnsById[op.columnId];
      if (!existing) {
        return { ...state, board: nextBoard };
      }
      return {
        ...state,
        board: nextBoard,
        columnsById: {
          ...state.columnsById,
          [op.columnId]: {
            ...existing,
            title: op.title
          }
        }
      };
    }

    case 'column.move': {
      const existing = state.columnsById[op.columnId];
      if (!existing) {
        return { ...state, board: nextBoard };
      }
      const nextColumnsById: Record<string, ColumnState> = {
        ...state.columnsById,
        [op.columnId]: {
          ...existing,
          position: op.position
        }
      };
      applyColumnRebalance(nextColumnsById, op.rebalanced);
      return {
        ...state,
        board: nextBoard,
        columnsById: nextColumnsById,
        columnOrder: computeColumnOrder(nextColumnsById)
      };
    }

    case 'column.delete': {
      if (!state.columnsById[op.columnId]) {
        return { ...state, board: nextBoard };
      }
      const nextColumnsById = { ...state.columnsById };
      delete nextColumnsById[op.columnId];
      const nextCardOrderByColumn = { ...state.cardOrderByColumn };
      delete nextCardOrderByColumn[op.columnId];
      return {
        ...state,
        board: nextBoard,
        columnsById: nextColumnsById,
        columnOrder: state.columnOrder.filter((id) => id !== op.columnId),
        cardOrderByColumn: nextCardOrderByColumn
      };
    }

    case 'card.create': {
      const createdCard: CardState = {
        id: op.cardId,
        boardId: state.board.id,
        columnId: op.columnId,
        title: op.title,
        description: op.description,
        position: op.position,
        descVersion: op.descVersion,
        createdBy: actorId,
        updatedBy: actorId,
        createdAt: timestamp,
        updatedAt: timestamp
      };
      const nextCardsById: Record<string, CardState> = {
        ...state.cardsById,
        [op.cardId]: createdCard
      };
      applyCardRebalance(nextCardsById, op.rebalanced);
      const nextColOrder = op.rebalanced
        ? computeColumnCardOrder(nextCardsById, op.columnId)
        : insertSortedCardId(state.cardOrderByColumn[op.columnId] ?? [], nextCardsById, createdCard);
      return {
        ...state,
        board: nextBoard,
        cardsById: nextCardsById,
        cardOrderByColumn: {
          ...state.cardOrderByColumn,
          [op.columnId]: nextColOrder
        }
      };
    }

    case 'card.update': {
      const existing = state.cardsById[op.cardId];
      if (!existing) {
        return { ...state, board: nextBoard };
      }
      return {
        ...state,
        board: nextBoard,
        cardsById: {
          ...state.cardsById,
          [op.cardId]: {
            ...existing,
            title: op.title ?? existing.title,
            description: op.description ?? existing.description,
            descVersion: op.descVersion,
            updatedBy: actorId,
            updatedAt: timestamp
          }
        }
      };
    }

    case 'card.move': {
      const existing = state.cardsById[op.cardId];
      if (!existing) {
        return { ...state, board: nextBoard };
      }
      const prevColumnId = existing.columnId;
      const movedCard: CardState = {
        ...existing,
        columnId: op.toColumnId,
        position: op.position,
        updatedBy: actorId,
        updatedAt: timestamp
      };
      const nextCardsById: Record<string, CardState> = {
        ...state.cardsById,
        [op.cardId]: movedCard
      };
      applyCardRebalance(nextCardsById, op.rebalanced);

      const nextCardOrderByColumn: Record<string, string[]> = {
        ...state.cardOrderByColumn
      };
      if (op.rebalanced) {
        nextCardOrderByColumn[op.toColumnId] = computeColumnCardOrder(nextCardsById, op.toColumnId);
        if (op.fromColumnId !== op.toColumnId) {
          nextCardOrderByColumn[op.fromColumnId] = computeColumnCardOrder(
            nextCardsById,
            op.fromColumnId
          );
        }
        if (prevColumnId !== op.fromColumnId && prevColumnId !== op.toColumnId) {
          nextCardOrderByColumn[prevColumnId] = computeColumnCardOrder(nextCardsById, prevColumnId);
        }
      } else {
        if (prevColumnId !== op.toColumnId) {
          const prevOrder = state.cardOrderByColumn[prevColumnId] ?? [];
          nextCardOrderByColumn[prevColumnId] = prevOrder.filter((id) => id !== op.cardId);
        }
        nextCardOrderByColumn[op.toColumnId] = insertSortedCardId(
          state.cardOrderByColumn[op.toColumnId] ?? [],
          nextCardsById,
          movedCard
        );
      }

      return {
        ...state,
        board: nextBoard,
        cardsById: nextCardsById,
        cardOrderByColumn: nextCardOrderByColumn
      };
    }

    case 'card.delete': {
      const existing = state.cardsById[op.cardId];
      if (!existing) {
        return { ...state, board: nextBoard };
      }
      const nextCardsById = { ...state.cardsById };
      delete nextCardsById[op.cardId];
      const existingOrder = state.cardOrderByColumn[existing.columnId] ?? [];
      return {
        ...state,
        board: nextBoard,
        cardsById: nextCardsById,
        cardOrderByColumn: {
          ...state.cardOrderByColumn,
          [existing.columnId]: existingOrder.filter((id) => id !== op.cardId)
        }
      };
    }
  }
}

export function applyCommittedOp(state: BoardState, envelope: CommittedOpEnvelope): BoardState {
  if (envelope.seq <= state.board.seq) {
    return state;
  }

  return applyResolvedOp(
    state,
    envelope.actorId,
    envelope.createdAt ?? state.board.createdAt,
    envelope.seq,
    envelope.op
  );
}

export function applyOptimisticOp(state: BoardState, input: OptimisticOpInput): BoardState {
  const timestamp = input.createdAt ?? state.board.createdAt;
  const { op } = input;

  switch (op.type) {
    case 'column.create': {
      if (state.columnsById[op.columnId]) {
        return state;
      }
      const orderedCols = state.columnOrder
        .map((id) => state.columnsById[id])
        .filter((col): col is ColumnState => col !== undefined);
      const computed = computeInsertPosition(orderedCols, op.columnId, op.afterColumnId);
      return applyResolvedOp(state, input.actorId, timestamp, state.board.seq, {
        type: 'column.create',
        columnId: op.columnId,
        title: op.title,
        position: computed.position,
        ...(computed.rebalanced ? { rebalanced: computed.rebalanced } : {})
      });
    }

    case 'column.rename': {
      const existing = state.columnsById[op.columnId];
      if (!existing) {
        return state;
      }
      return applyResolvedOp(state, input.actorId, timestamp, state.board.seq, {
        type: 'column.rename',
        columnId: op.columnId,
        title: op.title,
        previousTitle: existing.title
      });
    }

    case 'column.move': {
      const existing = state.columnsById[op.columnId];
      if (!existing) {
        return state;
      }
      const orderedCols = state.columnOrder
        .map((id) => state.columnsById[id])
        .filter((col): col is ColumnState => col !== undefined);
      const computed = computeInsertPosition(orderedCols, op.columnId, op.afterColumnId);
      return applyResolvedOp(state, input.actorId, timestamp, state.board.seq, {
        type: 'column.move',
        columnId: op.columnId,
        title: op.title ?? existing.title,
        afterColumnId: op.afterColumnId,
        position: computed.position,
        ...(computed.rebalanced ? { rebalanced: computed.rebalanced } : {})
      });
    }

    case 'column.delete': {
      const existing = state.columnsById[op.columnId];
      if (!existing) {
        return state;
      }
      const cardIds = state.cardOrderByColumn[op.columnId] ?? [];
      if (cardIds.length > 0) {
        return state;
      }
      return applyResolvedOp(state, input.actorId, timestamp, state.board.seq, {
        type: 'column.delete',
        columnId: op.columnId,
        title: op.title ?? existing.title
      });
    }

    case 'card.create': {
      const column = state.columnsById[op.columnId];
      if (!column || state.cardsById[op.cardId]) {
        return state;
      }
      const cardIds = state.cardOrderByColumn[op.columnId] ?? [];
      const orderedCards = cardIds
        .map((id) => state.cardsById[id])
        .filter((card): card is CardState => card !== undefined);
      const computed = computeInsertPosition(orderedCards, op.cardId, op.afterCardId);
      return applyResolvedOp(state, input.actorId, timestamp, state.board.seq, {
        type: 'card.create',
        cardId: op.cardId,
        columnId: op.columnId,
        columnTitle: column.title,
        title: op.title,
        description: op.description ?? '',
        position: computed.position,
        descVersion: 0,
        ...(computed.rebalanced ? { rebalanced: computed.rebalanced } : {})
      });
    }

    case 'card.update': {
      const existing = state.cardsById[op.cardId];
      if (!existing) {
        return state;
      }
      const nextDescVersion =
        op.description !== undefined ? existing.descVersion + 1 : existing.descVersion;
      return applyResolvedOp(state, input.actorId, timestamp, state.board.seq, {
        type: 'card.update',
        cardId: op.cardId,
        columnId: existing.columnId,
        titleSnapshot: op.titleSnapshot ?? op.title ?? existing.title,
        ...(op.title !== undefined ? { title: op.title } : {}),
        ...(op.description !== undefined ? { description: op.description } : {}),
        descVersion: nextDescVersion
      });
    }

    case 'card.move': {
      const existing = state.cardsById[op.cardId];
      const targetColumn = state.columnsById[op.toColumnId];
      if (!existing || !targetColumn) {
        return state;
      }
      const fromColumn = state.columnsById[existing.columnId];
      const targetIds = state.cardOrderByColumn[op.toColumnId] ?? [];
      const orderedTargetCards = targetIds
        .map((id) => state.cardsById[id])
        .filter((card): card is CardState => card !== undefined);
      const computed = computeInsertPosition(orderedTargetCards, op.cardId, op.afterCardId);
      return applyResolvedOp(state, input.actorId, timestamp, state.board.seq, {
        type: 'card.move',
        cardId: op.cardId,
        title: op.title ?? existing.title,
        fromColumnId: existing.columnId,
        fromColumnTitle: fromColumn?.title ?? targetColumn.title,
        toColumnId: op.toColumnId,
        toColumnTitle: targetColumn.title,
        afterCardId: op.afterCardId,
        position: computed.position,
        ...(computed.rebalanced ? { rebalanced: computed.rebalanced } : {})
      });
    }

    case 'card.delete': {
      const existing = state.cardsById[op.cardId];
      if (!existing) {
        return state;
      }
      const column = state.columnsById[existing.columnId];
      return applyResolvedOp(state, input.actorId, timestamp, state.board.seq, {
        type: 'card.delete',
        cardId: op.cardId,
        columnId: existing.columnId,
        columnTitle: column?.title ?? existing.title,
        title: op.title ?? existing.title
      });
    }
  }
}

export function replayCommittedOps(
  initialState: BoardState,
  envelopes: readonly CommittedOpEnvelope[]
): BoardState {
  const ordered = [...envelopes].sort((a, b) => a.seq - b.seq);
  let state = initialState;
  for (const envelope of ordered) {
    state = applyCommittedOp(state, envelope);
  }
  return state;
}
