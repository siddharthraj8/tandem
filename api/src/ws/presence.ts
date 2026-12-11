import {
  PRESENCE_BROADCAST_HZ,
  PRESENCE_RATE_LIMIT_PER_SEC,
  type DragPresence,
  type MemberPresence,
  type ServerMessage
} from '@tandem/shared';
import type { RoomManager, RoomSession } from './rooms.js';

export interface PresenceUpdateInput {
  editingCardId?: string | null;
  drag?: DragPresence | null;
}

interface SessionPresenceEntry {
  sessionId: string;
  userId: string;
  editingCardId: string | null;
  drag: DragPresence | null;
  updatedOrder: number;
}

interface RoomPresenceState {
  sessions: Map<string, SessionPresenceEntry>;
  knownUsers: Set<string>;
  lastBroadcastAtMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  updateCounter: number;
}

export interface CreatePresenceManagerOptions {
  rooms: RoomManager;
  now?: () => number;
  broadcastHz?: number;
  rateLimitPerSec?: number;
}

export class PresenceManager {
  private readonly rooms: RoomManager;
  private readonly now: () => number;
  private readonly minBroadcastIntervalMs: number;
  readonly rateLimitPerSec: number;
  private readonly boardPresence = new Map<string, RoomPresenceState>();

  constructor(options: CreatePresenceManagerOptions) {
    this.rooms = options.rooms;
    this.now = options.now ?? Date.now;
    const broadcastHz = options.broadcastHz ?? PRESENCE_BROADCAST_HZ;
    this.minBroadcastIntervalMs = Math.max(1, Math.ceil(1_000 / broadcastHz));
    this.rateLimitPerSec = options.rateLimitPerSec ?? PRESENCE_RATE_LIMIT_PER_SEC;
  }

  private getOrCreateRoom(boardId: string): RoomPresenceState {
    let state = this.boardPresence.get(boardId);
    if (!state) {
      state = {
        sessions: new Map(),
        knownUsers: new Set(),
        lastBroadcastAtMs: -Infinity,
        timer: null,
        updateCounter: 0
      };
      this.boardPresence.set(boardId, state);
    }
    return state;
  }

  private buildSnapshot(state: RoomPresenceState): MemberPresence[] {
    const byUser = new Map<
      string,
      {
        online: boolean;
        editingCardId: string | null;
        editingOrder: number;
        drag: DragPresence | null;
        dragOrder: number;
      }
    >();

    for (const userId of state.knownUsers) {
      byUser.set(userId, {
        online: false,
        editingCardId: null,
        editingOrder: -1,
        drag: null,
        dragOrder: -1
      });
    }

    for (const entry of state.sessions.values()) {
      const current = byUser.get(entry.userId) ?? {
        online: true,
        editingCardId: null,
        editingOrder: -1,
        drag: null,
        dragOrder: -1
      };
      current.online = true;

      if (entry.editingCardId !== null && entry.updatedOrder >= current.editingOrder) {
        current.editingCardId = entry.editingCardId;
        current.editingOrder = entry.updatedOrder;
      }
      if (entry.drag !== null && entry.updatedOrder >= current.dragOrder) {
        current.drag = entry.drag;
        current.dragOrder = entry.updatedOrder;
      }

      byUser.set(entry.userId, current);
    }

    return [...byUser.entries()].map(([userId, value]) => ({
      userId,
      online: value.online,
      editingCardId: value.editingCardId,
      drag: value.drag
    }));
  }

  private emitRoomPresence(boardId: string, state: RoomPresenceState): void {
    if (state.timer !== null) {
      clearTimeout(state.timer);
      state.timer = null;
    }

    state.lastBroadcastAtMs = this.now();
    const message: ServerMessage = {
      type: 'presence',
      members: this.buildSnapshot(state)
    };
    this.rooms.broadcastMessage(boardId, message);

    if (state.sessions.size === 0) {
      this.boardPresence.delete(boardId);
    }
  }

  private scheduleBroadcast(boardId: string, state: RoomPresenceState): void {
    const elapsedMs = this.now() - state.lastBroadcastAtMs;
    if (elapsedMs >= this.minBroadcastIntervalMs) {
      this.emitRoomPresence(boardId, state);
      return;
    }

    if (state.timer !== null) {
      return;
    }

    const delayMs = Math.max(1, this.minBroadcastIntervalMs - elapsedMs);
    state.timer = setTimeout(() => {
      const current = this.boardPresence.get(boardId);
      if (!current) {
        return;
      }
      current.timer = null;
      this.emitRoomPresence(boardId, current);
    }, delayMs);
    state.timer.unref();
  }

  joinSession(boardId: string, session: RoomSession): void {
    const state = this.getOrCreateRoom(boardId);
    state.knownUsers.add(session.userId);
    state.updateCounter += 1;
    state.sessions.set(session.id, {
      sessionId: session.id,
      userId: session.userId,
      editingCardId: null,
      drag: null,
      updatedOrder: state.updateCounter
    });

    if (this.now() - state.lastBroadcastAtMs < this.minBroadcastIntervalMs) {
      session.send({
        type: 'presence',
        members: this.buildSnapshot(state)
      });
    }
    this.scheduleBroadcast(boardId, state);
  }

  updateSession(boardId: string, session: RoomSession, input: PresenceUpdateInput): void {
    const state = this.boardPresence.get(boardId);
    if (!state) {
      return;
    }
    const existing = state.sessions.get(session.id);
    if (!existing) {
      return;
    }

    state.updateCounter += 1;
    existing.updatedOrder = state.updateCounter;
    if (input.editingCardId !== undefined) {
      existing.editingCardId = input.editingCardId;
    }
    if (input.drag !== undefined) {
      existing.drag = input.drag;
    }

    this.scheduleBroadcast(boardId, state);
  }

  clearUserEphemeralState(boardId: string, userId: string): void {
    const state = this.boardPresence.get(boardId);
    if (!state) {
      return;
    }

    let changed = false;
    for (const entry of state.sessions.values()) {
      if (entry.userId === userId && (entry.editingCardId !== null || entry.drag !== null)) {
        entry.editingCardId = null;
        entry.drag = null;
        changed = true;
      }
    }

    if (changed) {
      this.scheduleBroadcast(boardId, state);
    }
  }

  leaveSession(boardId: string, sessionId: string, removeKnownUserId?: string): void {
    const state = this.boardPresence.get(boardId);
    if (!state) {
      return;
    }

    const removed = state.sessions.delete(sessionId);
    if (removeKnownUserId) {
      state.knownUsers.delete(removeKnownUserId);
    }
    if (!removed && !removeKnownUserId) {
      return;
    }

    if (state.sessions.size === 0) {
      if (state.timer !== null) {
        clearTimeout(state.timer);
        state.timer = null;
      }
      this.boardPresence.delete(boardId);
      return;
    }

    this.scheduleBroadcast(boardId, state);
  }

  removeUserFromBoard(boardId: string, userId: string): void {
    const state = this.boardPresence.get(boardId);
    if (!state) {
      return;
    }

    state.knownUsers.delete(userId);
    for (const [sessionId, entry] of state.sessions) {
      if (entry.userId === userId) {
        state.sessions.delete(sessionId);
      }
    }

    if (state.sessions.size === 0) {
      if (state.timer !== null) {
        clearTimeout(state.timer);
        state.timer = null;
      }
      this.boardPresence.delete(boardId);
      return;
    }

    this.scheduleBroadcast(boardId, state);
  }

  getRoomSnapshot(boardId: string): MemberPresence[] {
    const state = this.boardPresence.get(boardId);
    if (!state) {
      return [];
    }
    return this.buildSnapshot(state);
  }

  close(): void {
    for (const state of this.boardPresence.values()) {
      if (state.timer !== null) {
        clearTimeout(state.timer);
        state.timer = null;
      }
    }
    this.boardPresence.clear();
  }
}
