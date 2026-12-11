import type { BoardState, CardState, ColumnState, CommittedOpEnvelope } from './messages.js';
import { sortOrderedItems, type RebalancedPosition } from './ordering.js';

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

export function applyCommittedOp(state: BoardState, envelope: CommittedOpEnvelope): BoardState {
  if (envelope.seq <= state.board.seq) {
    return state;
  }

  const timestamp = envelope.createdAt ?? state.board.createdAt;
  const nextBoard = {
    ...state.board,
    seq: envelope.seq
  };
  const { op } = envelope;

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
      const nextCardsById: Record<string, CardState> = {
        ...state.cardsById,
        [op.cardId]: {
          id: op.cardId,
          boardId: state.board.id,
          columnId: op.columnId,
          title: op.title,
          description: op.description,
          position: op.position,
          descVersion: op.descVersion,
          createdBy: envelope.actorId,
          updatedBy: envelope.actorId,
          createdAt: timestamp,
          updatedAt: timestamp
        }
      };
      applyCardRebalance(nextCardsById, op.rebalanced);
      return {
        ...state,
        board: nextBoard,
        cardsById: nextCardsById,
        cardOrderByColumn: {
          ...state.cardOrderByColumn,
          [op.columnId]: computeColumnCardOrder(nextCardsById, op.columnId)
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
            updatedBy: envelope.actorId,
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
      const nextCardsById: Record<string, CardState> = {
        ...state.cardsById,
        [op.cardId]: {
          ...existing,
          columnId: op.toColumnId,
          position: op.position,
          updatedBy: envelope.actorId,
          updatedAt: timestamp
        }
      };
      applyCardRebalance(nextCardsById, op.rebalanced);

      const nextCardOrderByColumn: Record<string, string[]> = {
        ...state.cardOrderByColumn,
        [op.toColumnId]: computeColumnCardOrder(nextCardsById, op.toColumnId)
      };
      if (op.fromColumnId !== op.toColumnId) {
        nextCardOrderByColumn[op.fromColumnId] = computeColumnCardOrder(
          nextCardsById,
          op.fromColumnId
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
