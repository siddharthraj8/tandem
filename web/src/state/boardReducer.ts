import {
  applyCommittedOp,
  applyOptimisticOp,
  type ActivityItem,
  type BoardMemberState,
  type BoardState,
  type ClientOp,
  type CommittedOpEnvelope,
  type MemberPresence,
  type RejectCode
} from '@tandem/shared';
import { formatMoveAnnouncement } from '../lib/dragIntent';

export interface PendingOpEntry {
  opId: string;
  actorId: string;
  op: ClientOp;
  createdAt: string;
}

export interface DescriptionConflict {
  opId: string;
  cardId: string;
  attemptedDescription: string;
  attemptedTitle?: string;
  latestDescription: string;
  latestDescVersion: number;
  conflictMessage: string;
}

export interface BoardNotice {
  id: string;
  kind: 'error' | 'info';
  message: string;
}

export interface RemoteColumnDrag {
  actorId: string;
  cardId: string;
  afterCardId: string | null;
}

export interface RemoteMoveHighlight {
  actorId: string;
  seq: number;
}

export interface EphemeralPresenceState {
  membersByUserId: Record<string, MemberPresence>;
  onlineUserSet: ReadonlySet<string>;
  editingUserByCardId: Record<string, string>;
  draggedByCardId: Record<string, string>;
  remoteDragByColumn: Record<string, RemoteColumnDrag>;
}

export interface BoardStoreState {
  currentUserId: string | null;
  confirmed: BoardState | null;
  lastSeq: number;
  pending: PendingOpEntry[];
  bufferedOps: Record<number, CommittedOpEnvelope>;
  resyncing: boolean;
  needsHelloResync: boolean;
  view: BoardState | null;
  ephemeral: EphemeralPresenceState;
  remoteMoveHighlights: Record<string, RemoteMoveHighlight>;
  lastNotice: BoardNotice | null;
  lastAnnouncement: string;
  descriptionConflict: DescriptionConflict | null;
  activityItems: ActivityItem[];
  activityNextBeforeSeq: number | null;
  activityLoaded: boolean;
}

export const INITIAL_BOARD_STORE_STATE: BoardStoreState = {
  currentUserId: null,
  confirmed: null,
  lastSeq: 0,
  pending: [],
  bufferedOps: {},
  resyncing: false,
  needsHelloResync: false,
  view: null,
  ephemeral: {
    membersByUserId: {},
    onlineUserSet: new Set<string>(),
    editingUserByCardId: {},
    draggedByCardId: {},
    remoteDragByColumn: {}
  },
  remoteMoveHighlights: {},
  lastNotice: null,
  lastAnnouncement: '',
  descriptionConflict: null,
  activityItems: [],
  activityNextBeforeSeq: null,
  activityLoaded: false
};

export type BoardStoreAction =
  | { type: 'INIT_SNAPSHOT'; state: BoardState; seq: number; currentUserId?: string }
  | { type: 'ENQUEUE_OP'; entry: PendingOpEntry }
  | { type: 'RECEIVE_REPLAY'; ops: CommittedOpEnvelope[]; seq: number }
  | { type: 'RECEIVE_SNAPSHOT'; state: BoardState; seq: number }
  | { type: 'RECEIVE_OP'; envelope: CommittedOpEnvelope }
  | {
      type: 'RECEIVE_REJECT';
      opId: string;
      code: RejectCode;
      message: string;
      latest?: { description: string; descVersion: number };
    }
  | {
      type: 'RECEIVE_MEMBER';
      message:
        | {
            type: 'member';
            userId: string;
            role: BoardMemberState['role'];
            displayName?: string;
            markerIndex?: number;
          }
        | { type: 'member'; userId: string; removed: true };
    }
  | { type: 'RECEIVE_PRESENCE'; members: MemberPresence[] }
  | { type: 'MARK_RESYNC_SENT' }
  | { type: 'DISMISS_NOTICE' }
  | { type: 'CLEAR_CONFLICT' }
  | { type: 'SHOW_NOTICE'; notice: BoardNotice }
  | { type: 'SET_ACTIVITY_PAGE'; items: ActivityItem[]; nextBeforeSeq: number | null; append: boolean }
  | { type: 'RENAME_BOARD'; title: string };

function recomputeView(confirmed: BoardState | null, pending: readonly PendingOpEntry[]): BoardState | null {
  if (!confirmed) {
    return null;
  }
  if (pending.length === 0) {
    return confirmed;
  }
  let next = confirmed;
  for (const entry of pending) {
    next = applyOptimisticOp(next, {
      actorId: entry.actorId,
      op: entry.op,
      createdAt: entry.createdAt
    });
  }
  return next;
}

function envelopeToActivityItem(
  envelope: CommittedOpEnvelope,
  members: readonly BoardMemberState[],
  fallbackTime: string
): ActivityItem {
  const actor = members.find((member) => member.userId === envelope.actorId);
  return {
    seq: envelope.seq,
    opId: envelope.opId,
    actorId: envelope.actorId,
    actorDisplayName: actor?.displayName ?? 'Former member',
    actorMarkerIndex: actor ? actor.markerIndex : null,
    type: envelope.op.type,
    op: envelope.op,
    createdAt: envelope.createdAt ?? fallbackTime
  };
}

function mergeActivityEnvelopes(
  existingItems: readonly ActivityItem[],
  envelopes: readonly CommittedOpEnvelope[],
  members: readonly BoardMemberState[],
  fallbackTime: string
): ActivityItem[] {
  if (envelopes.length === 0) {
    return existingItems as ActivityItem[];
  }
  const seenSeq = new Set(existingItems.map((item) => item.seq));
  const additions: ActivityItem[] = [];
  for (const envelope of envelopes) {
    if (!seenSeq.has(envelope.seq)) {
      seenSeq.add(envelope.seq);
      additions.push(envelopeToActivityItem(envelope, members, fallbackTime));
    }
  }
  if (additions.length === 0) {
    return existingItems as ActivityItem[];
  }
  return [...additions, ...existingItems].sort((a, b) => b.seq - a.seq);
}

function flushBufferedContiguous(
  startConfirmed: BoardState,
  startSeq: number,
  startBuffered: Record<number, CommittedOpEnvelope>,
  startPending: readonly PendingOpEntry[],
  appliedEnvelopes: CommittedOpEnvelope[]
): {
  confirmed: BoardState;
  lastSeq: number;
  bufferedOps: Record<number, CommittedOpEnvelope>;
  pending: PendingOpEntry[];
} {
  let confirmed = startConfirmed;
  let lastSeq = startSeq;
  const bufferedOps = { ...startBuffered };
  const ackedOpIds = new Set<string>();

  while (true) {
    const next = bufferedOps[lastSeq + 1];
    if (!next) {
      break;
    }
    delete bufferedOps[lastSeq + 1];
    confirmed = applyCommittedOp(confirmed, next);
    lastSeq = next.seq;
    ackedOpIds.add(next.opId);
    appliedEnvelopes.push(next);
  }

  const pending =
    ackedOpIds.size > 0
      ? startPending.filter((entry) => !ackedOpIds.has(entry.opId))
      : [...startPending];

  return { confirmed, lastSeq, bufferedOps, pending };
}

function pruneBufferedBeforeSeq(
  bufferedOps: Record<number, CommittedOpEnvelope>,
  seq: number
): Record<number, CommittedOpEnvelope> {
  const next: Record<number, CommittedOpEnvelope> = {};
  for (const [key, value] of Object.entries(bufferedOps)) {
    if (Number(key) > seq) {
      next[Number(key)] = value;
    }
  }
  return next;
}

function shallowRecordEqual(
  a: Record<string, string>,
  b: Record<string, string>
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  for (const key of keysA) {
    if (a[key] !== b[key]) {
      return false;
    }
  }
  return true;
}

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const value of a) {
    if (!b.has(value)) {
      return false;
    }
  }
  return true;
}

function remoteDragsEqual(
  a: Record<string, RemoteColumnDrag>,
  b: Record<string, RemoteColumnDrag>
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  for (const key of keysA) {
    if (a[key] !== b[key]) {
      return false;
    }
  }
  return true;
}

function sameMemberPresence(a: MemberPresence, b: MemberPresence): boolean {
  if (a.online !== b.online || a.editingCardId !== b.editingCardId) {
    return false;
  }
  if (a.drag === b.drag) {
    return true;
  }
  if (!a.drag || !b.drag) {
    return false;
  }
  return (
    a.drag.cardId === b.drag.cardId &&
    a.drag.columnId === b.drag.columnId &&
    a.drag.afterCardId === b.drag.afterCardId
  );
}

function deriveEphemeralMaps(
  members: readonly MemberPresence[],
  currentUserId: string | null,
  previous: EphemeralPresenceState
): EphemeralPresenceState {
  const membersByUserId: Record<string, MemberPresence> = {};
  const nextOnlineSet = new Set<string>();
  const editingUserByCardId: Record<string, string> = {};
  const draggedByCardId: Record<string, string> = {};
  const remoteDragByColumn: Record<string, RemoteColumnDrag> = {};

  let membersChanged = Object.keys(previous.membersByUserId).length !== members.length;

  for (const member of members) {
    const prevMember = previous.membersByUserId[member.userId];
    if (prevMember && sameMemberPresence(prevMember, member)) {
      membersByUserId[member.userId] = prevMember;
    } else {
      membersChanged = true;
      membersByUserId[member.userId] = member;
    }
    if (member.online) {
      nextOnlineSet.add(member.userId);
    }
    if (!member.online || (currentUserId !== null && member.userId === currentUserId)) {
      continue;
    }
    if (member.editingCardId && !editingUserByCardId[member.editingCardId]) {
      editingUserByCardId[member.editingCardId] = member.userId;
    }
    if (member.drag) {
      draggedByCardId[member.drag.cardId] = member.userId;
      const existingColDrag = previous.remoteDragByColumn[member.drag.columnId];
      if (
        existingColDrag &&
        existingColDrag.actorId === member.userId &&
        existingColDrag.cardId === member.drag.cardId &&
        existingColDrag.afterCardId === member.drag.afterCardId
      ) {
        remoteDragByColumn[member.drag.columnId] = existingColDrag;
      } else if (!remoteDragByColumn[member.drag.columnId]) {
        remoteDragByColumn[member.drag.columnId] = {
          actorId: member.userId,
          cardId: member.drag.cardId,
          afterCardId: member.drag.afterCardId
        };
      }
    }
  }

  const stableMembersByUserId = membersChanged ? membersByUserId : previous.membersByUserId;
  const stableOnlineSet = setsEqual(nextOnlineSet, previous.onlineUserSet)
    ? previous.onlineUserSet
    : nextOnlineSet;
  const stableEditing = shallowRecordEqual(editingUserByCardId, previous.editingUserByCardId)
    ? previous.editingUserByCardId
    : editingUserByCardId;
  const stableDragged = shallowRecordEqual(draggedByCardId, previous.draggedByCardId)
    ? previous.draggedByCardId
    : draggedByCardId;
  const stableRemoteDrags = remoteDragsEqual(remoteDragByColumn, previous.remoteDragByColumn)
    ? previous.remoteDragByColumn
    : remoteDragByColumn;

  if (
    stableMembersByUserId === previous.membersByUserId &&
    stableOnlineSet === previous.onlineUserSet &&
    stableEditing === previous.editingUserByCardId &&
    stableDragged === previous.draggedByCardId &&
    stableRemoteDrags === previous.remoteDragByColumn
  ) {
    return previous;
  }

  return {
    membersByUserId: stableMembersByUserId,
    onlineUserSet: stableOnlineSet,
    editingUserByCardId: stableEditing,
    draggedByCardId: stableDragged,
    remoteDragByColumn: stableRemoteDrags
  };
}

function buildRemoteMoveAnnouncement(
  view: BoardState | null,
  confirmed: BoardState,
  envelopes: readonly CommittedOpEnvelope[],
  pendingBeforeIds: ReadonlySet<string>,
  currentUserId: string | null
): string | null {
  if (!view) {
    return null;
  }
  for (let i = envelopes.length - 1; i >= 0; i -= 1) {
    const env = envelopes[i]!;
    if (pendingBeforeIds.has(env.opId)) {
      continue;
    }
    if (currentUserId !== null && env.actorId === currentUserId) {
      continue;
    }
    if (env.op.type === 'card.move') {
      const actor =
        confirmed.members.find((member) => member.userId === env.actorId)?.displayName ??
        'Teammate';
      const movedCard = view.cardsById[env.op.cardId];
      const destColumn = view.columnsById[env.op.toColumnId];
      const destOrder = view.cardOrderByColumn[env.op.toColumnId] ?? [];
      const idx = destOrder.indexOf(env.op.cardId);
      const cardTitle = movedCard?.title ?? env.op.title;
      const colTitle = destColumn?.title ?? env.op.toColumnTitle;
      if (idx !== -1) {
        return `${actor} moved ${cardTitle} to ${colTitle}, position ${idx + 1} of ${Math.max(1, destOrder.length)}.`;
      }
      return `${actor} moved ${cardTitle} to ${colTitle}.`;
    }
    if (env.op.type === 'column.move') {
      const actor =
        confirmed.members.find((member) => member.userId === env.actorId)?.displayName ??
        'Teammate';
      const movedCol = view.columnsById[env.op.columnId];
      const idx = view.columnOrder.indexOf(env.op.columnId);
      const colTitle = movedCol?.title ?? env.op.title;
      if (idx !== -1) {
        return `${actor} moved column ${colTitle} to position ${idx + 1} of ${Math.max(1, view.columnOrder.length)}.`;
      }
    }
  }
  return null;
}

function collectRemoteMoveHighlights(
  existing: Record<string, RemoteMoveHighlight>,
  envelopes: readonly CommittedOpEnvelope[],
  localAckedOpIds: ReadonlySet<string>,
  currentUserId: string | null
): Record<string, RemoteMoveHighlight> {
  let next = existing;
  for (const envelope of envelopes) {
    if (envelope.op.type === 'card.delete' && next[envelope.op.cardId]) {
      if (next === existing) {
        next = { ...existing };
      }
      delete next[envelope.op.cardId];
      continue;
    }
    if (
      envelope.op.type === 'card.move' &&
      !localAckedOpIds.has(envelope.opId) &&
      (currentUserId === null || envelope.actorId !== currentUserId)
    ) {
      if (next === existing) {
        next = { ...existing };
      }
      next[envelope.op.cardId] = {
        actorId: envelope.actorId,
        seq: envelope.seq
      };
    }
  }
  return next;
}

export function boardReducer(
  state: BoardStoreState,
  action: BoardStoreAction
): BoardStoreState {
  switch (action.type) {
    case 'INIT_SNAPSHOT': {
      const pending = state.pending;
      const bufferedOps = pruneBufferedBeforeSeq(state.bufferedOps, action.seq);
      const view = recomputeView(action.state, pending);
      const currentUserId = action.currentUserId ?? state.currentUserId;
      return {
        ...state,
        currentUserId,
        confirmed: action.state,
        lastSeq: action.seq,
        bufferedOps,
        resyncing: false,
        needsHelloResync: false,
        view
      };
    }

    case 'ENQUEUE_OP': {
      if (!state.confirmed) {
        return state;
      }
      if (state.pending.some((entry) => entry.opId === action.entry.opId)) {
        return state;
      }
      const pending = [...state.pending, action.entry];
      const nextView = recomputeView(state.confirmed, pending);
      let lastAnnouncement = state.lastAnnouncement;
      if (nextView && action.entry.op.type === 'card.move') {
        const movedCard = nextView.cardsById[action.entry.op.cardId];
        const destColumn = nextView.columnsById[action.entry.op.toColumnId];
        const destOrder = nextView.cardOrderByColumn[action.entry.op.toColumnId] ?? [];
        const positionIndex = destOrder.indexOf(action.entry.op.cardId);
        if (movedCard && destColumn && positionIndex !== -1) {
          lastAnnouncement = formatMoveAnnouncement(
            movedCard.title,
            destColumn.title,
            positionIndex,
            destOrder.length
          );
        }
      } else if (nextView && action.entry.op.type === 'column.move') {
        const movedColumn = nextView.columnsById[action.entry.op.columnId];
        const colIndex = nextView.columnOrder.indexOf(action.entry.op.columnId);
        if (movedColumn && colIndex !== -1) {
          lastAnnouncement = `Moved column ${movedColumn.title} to position ${colIndex + 1} of ${nextView.columnOrder.length}.`;
        }
      }
      return {
        ...state,
        pending,
        view: nextView,
        lastAnnouncement
      };
    }

    case 'RECEIVE_REPLAY': {
      if (!state.confirmed) {
        return state;
      }
      let confirmed = state.confirmed;
      let lastSeq = state.lastSeq;
      const bufferedOps = { ...state.bufferedOps };
      const ackedOpIds = new Set<string>();
      const appliedEnvelopes: CommittedOpEnvelope[] = [];

      const orderedOps = [...action.ops].sort((a, b) => a.seq - b.seq);
      for (const envelope of orderedOps) {
        ackedOpIds.add(envelope.opId);
        if (envelope.seq <= lastSeq) {
          continue;
        }
        if (envelope.seq === lastSeq + 1) {
          confirmed = applyCommittedOp(confirmed, envelope);
          lastSeq = envelope.seq;
          appliedEnvelopes.push(envelope);
        } else {
          bufferedOps[envelope.seq] = envelope;
        }
      }

      if (orderedOps.length === 0 && action.seq > lastSeq) {
        lastSeq = action.seq;
        confirmed = {
          ...confirmed,
          board: {
            ...confirmed.board,
            seq: lastSeq
          }
        };
      }

      const pendingAfterReplay = state.pending.filter((entry) => !ackedOpIds.has(entry.opId));
      const flushed = flushBufferedContiguous(
        confirmed,
        lastSeq,
        bufferedOps,
        pendingAfterReplay,
        appliedEnvelopes
      );
      const remainingBufferCount = Object.keys(flushed.bufferedOps).length;
      const view = recomputeView(flushed.confirmed, flushed.pending);
      const activityItems = state.activityLoaded
        ? mergeActivityEnvelopes(
            state.activityItems,
            appliedEnvelopes,
            flushed.confirmed.members,
            flushed.confirmed.board.createdAt
          )
        : state.activityItems;

      return {
        ...state,
        confirmed: flushed.confirmed,
        lastSeq: flushed.lastSeq,
        bufferedOps: flushed.bufferedOps,
        pending: flushed.pending,
        resyncing: remainingBufferCount > 0,
        needsHelloResync: remainingBufferCount > 0 ? state.needsHelloResync : false,
        view,
        activityItems
      };
    }

    case 'RECEIVE_SNAPSHOT': {
      const pruned = pruneBufferedBeforeSeq(state.bufferedOps, action.seq);
      const appliedEnvelopes: CommittedOpEnvelope[] = [];
      const flushed = flushBufferedContiguous(
        action.state,
        action.seq,
        pruned,
        state.pending,
        appliedEnvelopes
      );
      const remainingBufferCount = Object.keys(flushed.bufferedOps).length;
      return {
        ...state,
        confirmed: flushed.confirmed,
        lastSeq: flushed.lastSeq,
        bufferedOps: flushed.bufferedOps,
        pending: flushed.pending,
        resyncing: remainingBufferCount > 0,
        needsHelloResync: false,
        view: recomputeView(flushed.confirmed, flushed.pending)
      };
    }

    case 'RECEIVE_OP': {
      if (!state.confirmed) {
        return state;
      }
      const { envelope } = action;
      const hadPending = state.pending.some((entry) => entry.opId === envelope.opId);
      const nextPending = hadPending
        ? state.pending.filter((entry) => entry.opId !== envelope.opId)
        : state.pending;

      if (envelope.seq <= state.lastSeq) {
        if (!hadPending) {
          return state;
        }
        return {
          ...state,
          pending: nextPending,
          view: recomputeView(state.confirmed, nextPending)
        };
      }

      if (state.resyncing || envelope.seq > state.lastSeq + 1) {
        const bufferedOps = {
          ...state.bufferedOps,
          [envelope.seq]: envelope
        };
        return {
          ...state,
          pending: nextPending,
          bufferedOps,
          resyncing: true,
          needsHelloResync: state.resyncing ? state.needsHelloResync : true,
          view: hadPending ? recomputeView(state.confirmed, nextPending) : state.view
        };
      }

      const appliedEnvelopes: CommittedOpEnvelope[] = [envelope];
      const nextConfirmed = applyCommittedOp(state.confirmed, envelope);
      const flushed = flushBufferedContiguous(
        nextConfirmed,
        envelope.seq,
        state.bufferedOps,
        nextPending,
        appliedEnvelopes
      );
      const remainingBufferCount = Object.keys(flushed.bufferedOps).length;
      const activityItems = state.activityLoaded
        ? mergeActivityEnvelopes(
            state.activityItems,
            appliedEnvelopes,
            flushed.confirmed.members,
            flushed.confirmed.board.createdAt
          )
        : state.activityItems;
      const pendingBeforeIds = new Set(state.pending.map((entry) => entry.opId));
      const nextView = recomputeView(flushed.confirmed, flushed.pending);
      const localAcked = new Set<string>(hadPending ? [envelope.opId] : []);
      const remoteMoveHighlights = collectRemoteMoveHighlights(
        state.remoteMoveHighlights,
        appliedEnvelopes,
        localAcked,
        state.currentUserId
      );
      const remoteAnnouncement = buildRemoteMoveAnnouncement(
        nextView,
        flushed.confirmed,
        appliedEnvelopes,
        pendingBeforeIds,
        state.currentUserId
      );

      return {
        ...state,
        confirmed: flushed.confirmed,
        lastSeq: flushed.lastSeq,
        bufferedOps: flushed.bufferedOps,
        pending: flushed.pending,
        resyncing: remainingBufferCount > 0,
        needsHelloResync: remainingBufferCount > 0 ? state.needsHelloResync : false,
        view: nextView,
        remoteMoveHighlights,
        ...(remoteAnnouncement !== null ? { lastAnnouncement: remoteAnnouncement } : {}),
        activityItems
      };
    }

    case 'RECEIVE_REJECT': {
      const rejectedEntry = state.pending.find((entry) => entry.opId === action.opId);
      const nextPending = state.pending.filter((entry) => entry.opId !== action.opId);
      const nextView = recomputeView(state.confirmed, nextPending);

      if (
        action.code === 'CONFLICT' &&
        action.latest &&
        rejectedEntry?.op.type === 'card.update' &&
        rejectedEntry.op.description !== undefined
      ) {
        return {
          ...state,
          pending: nextPending,
          view: nextView,
          descriptionConflict: {
            opId: action.opId,
            cardId: rejectedEntry.op.cardId,
            attemptedDescription: rejectedEntry.op.description,
            ...(rejectedEntry.op.title !== undefined
              ? { attemptedTitle: rejectedEntry.op.title }
              : {}),
            latestDescription: action.latest.description,
            latestDescVersion: action.latest.descVersion,
            conflictMessage: action.message
          }
        };
      }

      return {
        ...state,
        pending: nextPending,
        view: nextView,
        lastAnnouncement: action.message,
        lastNotice: {
          id: action.opId,
          kind: 'error',
          message: action.message
        }
      };
    }

    case 'RECEIVE_MEMBER': {
      if (!state.confirmed) {
        return state;
      }
      const msg = action.message;
      let nextMembers: BoardMemberState[];
      if ('removed' in msg && msg.removed) {
        nextMembers = state.confirmed.members.filter((m) => m.userId !== msg.userId);
      } else if ('role' in msg) {
        const existingIndex = state.confirmed.members.findIndex((m) => m.userId === msg.userId);
        if (existingIndex >= 0) {
          nextMembers = state.confirmed.members.map((m, idx) =>
            idx === existingIndex
              ? {
                  ...m,
                  role: msg.role,
                  ...(msg.displayName !== undefined ? { displayName: msg.displayName } : {}),
                  ...(msg.markerIndex !== undefined ? { markerIndex: msg.markerIndex } : {})
                }
              : m
          );
        } else if (msg.displayName !== undefined && msg.markerIndex !== undefined) {
          nextMembers = [
            ...state.confirmed.members,
            {
              userId: msg.userId,
              displayName: msg.displayName,
              role: msg.role,
              markerIndex: msg.markerIndex,
              joinedAt: state.confirmed.board.createdAt
            }
          ];
        } else {
          nextMembers = state.confirmed.members;
        }
      } else {
        nextMembers = state.confirmed.members;
      }

      if (nextMembers === state.confirmed.members) {
        return state;
      }

      const nextConfirmed: BoardState = {
        ...state.confirmed,
        members: nextMembers
      };
      return {
        ...state,
        confirmed: nextConfirmed,
        view: recomputeView(nextConfirmed, state.pending)
      };
    }

    case 'RECEIVE_PRESENCE': {
      const nextEphemeral = deriveEphemeralMaps(
        action.members,
        state.currentUserId,
        state.ephemeral
      );
      if (nextEphemeral === state.ephemeral) {
        return state;
      }
      return {
        ...state,
        ephemeral: nextEphemeral
      };
    }

    case 'MARK_RESYNC_SENT': {
      if (!state.needsHelloResync) {
        return state;
      }
      return {
        ...state,
        needsHelloResync: false
      };
    }

    case 'DISMISS_NOTICE': {
      if (!state.lastNotice) {
        return state;
      }
      return {
        ...state,
        lastNotice: null
      };
    }

    case 'CLEAR_CONFLICT': {
      if (!state.descriptionConflict) {
        return state;
      }
      return {
        ...state,
        descriptionConflict: null
      };
    }

    case 'SHOW_NOTICE': {
      return {
        ...state,
        lastNotice: action.notice
      };
    }

    case 'SET_ACTIVITY_PAGE': {
      if (!action.append) {
        return {
          ...state,
          activityItems: action.items,
          activityNextBeforeSeq: action.nextBeforeSeq,
          activityLoaded: true
        };
      }
      const seenSeq = new Set(state.activityItems.map((item) => item.seq));
      const nextItems = [...state.activityItems];
      for (const item of action.items) {
        if (!seenSeq.has(item.seq)) {
          seenSeq.add(item.seq);
          nextItems.push(item);
        }
      }
      return {
        ...state,
        activityItems: nextItems,
        activityNextBeforeSeq: action.nextBeforeSeq,
        activityLoaded: true
      };
    }

    case 'RENAME_BOARD': {
      if (!state.confirmed) {
        return state;
      }
      const nextConfirmed: BoardState = {
        ...state.confirmed,
        board: {
          ...state.confirmed.board,
          title: action.title
        }
      };
      return {
        ...state,
        confirmed: nextConfirmed,
        view: recomputeView(nextConfirmed, state.pending)
      };
    }
  }
}
