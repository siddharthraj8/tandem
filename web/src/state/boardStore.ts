import type {
  ActivityItem,
  BoardMemberState,
  CardState,
  ClientMessage,
  ClientOp,
  ColumnState,
  MemberPresence,
  ServerMessage
} from '@tandem/shared';
import { useSyncExternalStore } from 'react';
import {
  boardReducer,
  INITIAL_BOARD_STORE_STATE,
  type BoardNotice,
  type BoardStoreAction,
  type BoardStoreState,
  type DescriptionConflict,
  type RemoteColumnDrag,
  type RemoteMoveHighlight
} from './boardReducer';

const EMPTY_IDS: string[] = [];
const EMPTY_MEMBERS: BoardMemberState[] = [];

export class BoardStore {
  private state: BoardStoreState = INITIAL_BOARD_STORE_STATE;
  private readonly listeners = new Set<() => void>();
  private sendWsMessage: ((message: ClientMessage) => boolean) | null = null;
  private beforeViewMutation: ((action: BoardStoreAction) => void) | null = null;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): BoardStoreState => {
    return this.state;
  };

  attachSender(sender: ((message: ClientMessage) => boolean) | null): void {
    this.sendWsMessage = sender;
  }

  attachBeforeViewMutation(hook: ((action: BoardStoreAction) => void) | null): void {
    this.beforeViewMutation = hook;
  }

  dispatch(action: BoardStoreAction): void {
    const next = boardReducer(this.state, action);
    if (next === this.state) {
      return;
    }
    if (next.view !== this.state.view) {
      this.beforeViewMutation?.(action);
    }
    this.state = next;
    for (const listener of this.listeners) {
      listener();
    }
  }

  submitOp(actorId: string, op: ClientOp, opId: string = crypto.randomUUID()): string {
    this.dispatch({
      type: 'ENQUEUE_OP',
      entry: {
        opId,
        actorId,
        op,
        createdAt: new Date().toISOString()
      }
    });
    this.sendWsMessage?.({
      type: 'op',
      opId,
      op
    });
    return opId;
  }

  resendPendingOps(): void {
    if (!this.sendWsMessage) {
      return;
    }
    for (const entry of this.state.pending) {
      this.sendWsMessage({
        type: 'op',
        opId: entry.opId,
        op: entry.op
      });
    }
  }

  handleServerMessage(message: ServerMessage): void {
    switch (message.type) {
      case 'replay':
        this.dispatch({
          type: 'RECEIVE_REPLAY',
          ops: message.ops,
          seq: message.seq
        });
        this.resendPendingOps();
        return;

      case 'snapshot':
        this.dispatch({
          type: 'RECEIVE_SNAPSHOT',
          state: message.state,
          seq: message.seq
        });
        this.resendPendingOps();
        return;

      case 'op': {
        this.dispatch({
          type: 'RECEIVE_OP',
          envelope: {
            seq: message.seq,
            opId: message.opId,
            actorId: message.actorId,
            op: message.op,
            ...(message.createdAt ? { createdAt: message.createdAt } : {})
          }
        });
        if (this.state.needsHelloResync && this.state.confirmed) {
          const sent = this.sendWsMessage?.({
            type: 'hello',
            boardId: this.state.confirmed.board.id,
            lastSeq: this.state.lastSeq
          });
          if (sent) {
            this.dispatch({ type: 'MARK_RESYNC_SENT' });
          }
        }
        return;
      }

      case 'reject':
        this.dispatch({
          type: 'RECEIVE_REJECT',
          opId: message.opId,
          code: message.code,
          message: message.message,
          ...(message.latest ? { latest: message.latest } : {})
        });
        return;

      case 'member':
        this.dispatch({
          type: 'RECEIVE_MEMBER',
          message
        });
        return;

      case 'presence':
        this.dispatch({
          type: 'RECEIVE_PRESENCE',
          members: message.members
        });
        return;

      case 'error':
        this.dispatch({
          type: 'SHOW_NOTICE',
          notice: {
            id: `err-${Date.now()}`,
            kind: 'error',
            message: message.message
          }
        });
        return;

      case 'pong':
        return;
    }
  }
}

export function useBoardSelector<T>(store: BoardStore, selector: (state: BoardStoreState) => T): T {
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getSnapshot()),
    () => selector(store.getSnapshot())
  );
}

export function useBoardTitle(store: BoardStore): string {
  return useBoardSelector(store, (state) => state.view?.board.title ?? '');
}

export function useBoardLoaded(store: BoardStore): boolean {
  return useBoardSelector(store, (state) => state.view !== null);
}

export function useLastSeq(store: BoardStore): number {
  return useBoardSelector(store, (state) => state.lastSeq);
}

export function useBoardMembers(store: BoardStore): readonly BoardMemberState[] {
  return useBoardSelector(store, (state) => state.view?.members ?? EMPTY_MEMBERS);
}

export function useEphemeralMembers(store: BoardStore): Record<string, MemberPresence> {
  return useBoardSelector(store, (state) => state.ephemeral.membersByUserId);
}

export function useOnlineUserIds(store: BoardStore): ReadonlySet<string> {
  return useBoardSelector(store, (state) => state.ephemeral.onlineUserSet);
}

export function useHasPresenceData(store: BoardStore): boolean {
  return useBoardSelector(store, (state) => Object.keys(state.ephemeral.membersByUserId).length > 0);
}

export function useBoardColumnOrder(store: BoardStore): readonly string[] {
  return useBoardSelector(store, (state) => state.view?.columnOrder ?? EMPTY_IDS);
}

export function useColumn(store: BoardStore, columnId: string): ColumnState | undefined {
  return useBoardSelector(store, (state) => state.view?.columnsById[columnId]);
}

export function useColumnCardIds(store: BoardStore, columnId: string): readonly string[] {
  return useBoardSelector(store, (state) => state.view?.cardOrderByColumn[columnId] ?? EMPTY_IDS);
}

export function useCard(store: BoardStore, cardId: string): CardState | undefined {
  return useBoardSelector(store, (state) => state.view?.cardsById[cardId]);
}

export function useBoardNotice(store: BoardStore): BoardNotice | null {
  return useBoardSelector(store, (state) => state.lastNotice);
}

export function useBoardAnnouncement(store: BoardStore): string {
  return useBoardSelector(store, (state) => state.lastAnnouncement);
}

export function useDescriptionConflict(store: BoardStore): DescriptionConflict | null {
  return useBoardSelector(store, (state) => state.descriptionConflict);
}

export function useActivityItems(store: BoardStore): readonly ActivityItem[] {
  return useBoardSelector(store, (state) => state.activityItems);
}

export function useActivityNextBeforeSeq(store: BoardStore): number | null {
  return useBoardSelector(store, (state) => state.activityNextBeforeSeq);
}

export function useActivityLoaded(store: BoardStore): boolean {
  return useBoardSelector(store, (state) => state.activityLoaded);
}

export function useCardRemoteEditingUserId(store: BoardStore, cardId: string): string | null {
  return useBoardSelector(store, (state) => state.ephemeral.editingUserByCardId[cardId] ?? null);
}

export function useIsCardRemoteDragged(store: BoardStore, cardId: string): boolean {
  return useBoardSelector(store, (state) => state.ephemeral.draggedByCardId[cardId] !== undefined);
}

export function useColumnRemoteDrag(
  store: BoardStore,
  columnId: string
): RemoteColumnDrag | undefined {
  return useBoardSelector(store, (state) => state.ephemeral.remoteDragByColumn[columnId]);
}

export function useCardRemoteMoveHighlight(
  store: BoardStore,
  cardId: string
): RemoteMoveHighlight | undefined {
  return useBoardSelector(store, (state) => state.remoteMoveHighlights[cardId]);
}
