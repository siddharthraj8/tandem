import type { BoardRole, ServerMessage } from '@tandem/shared';

export type ServerOpMessage = Extract<ServerMessage, { type: 'op' }>;

export interface RoomSession {
  id: string;
  userId: string;
  boardId: string | null;
  role?: BoardRole;
  loadingHello: boolean;
  bufferedWhileHello: ServerOpMessage[];
  send(message: ServerMessage): void;
  close(code?: number, reason?: string): void;
}

interface RoomState {
  sessions: Set<RoomSession>;
  inFlightCommits: number;
  lastBroadcastSeq: number | null;
  pendingOps: Map<number, ServerOpMessage>;
}

export class RoomManager {
  private readonly rooms = new Map<string, RoomState>();

  private getOrCreateRoom(boardId: string): RoomState {
    let room = this.rooms.get(boardId);
    if (!room) {
      room = {
        sessions: new Set(),
        inFlightCommits: 0,
        lastBroadcastSeq: null,
        pendingOps: new Map()
      };
      this.rooms.set(boardId, room);
    }
    return room;
  }

  private cleanupRoomIfEmpty(boardId: string): void {
    const room = this.rooms.get(boardId);
    if (!room) {
      return;
    }
    if (
      room.sessions.size === 0 &&
      room.inFlightCommits === 0 &&
      room.pendingOps.size === 0
    ) {
      this.rooms.delete(boardId);
    }
  }

  private broadcastToRoom(room: RoomState, message: ServerMessage): void {
    for (const session of room.sessions) {
      if (message.type === 'op' && session.loadingHello) {
        session.bufferedWhileHello.push(message);
      } else if (!session.loadingHello) {
        session.send(message);
      }
    }
  }

  private flushPendingOps(boardId: string, room: RoomState): void {
    const sortedSeqs = [...room.pendingOps.keys()].sort((a, b) => a - b);

    for (const seq of sortedSeqs) {
      if (room.lastBroadcastSeq !== null) {
        if (seq <= room.lastBroadcastSeq) {
          room.pendingOps.delete(seq);
          continue;
        }
        if (seq > room.lastBroadcastSeq + 1 && room.inFlightCommits > 0) {
          break;
        }
      } else if (room.inFlightCommits > 0) {
        break;
      }

      const opMsg = room.pendingOps.get(seq);
      room.pendingOps.delete(seq);
      if (!opMsg) {
        continue;
      }
      room.lastBroadcastSeq = seq;
      this.broadcastToRoom(room, opMsg);
    }

    this.cleanupRoomIfEmpty(boardId);
  }

  beginHello(boardId: string, session: RoomSession): void {
    if (session.boardId && session.boardId !== boardId) {
      this.leave(session);
    }
    const room = this.getOrCreateRoom(boardId);
    session.boardId = boardId;
    session.loadingHello = true;
    session.bufferedWhileHello = [];
    room.sessions.add(session);
  }

  finishHello(boardId: string, session: RoomSession, snapshotSeq: number): void {
    const room = this.rooms.get(boardId);
    if (!room || !room.sessions.has(session) || session.boardId !== boardId) {
      return;
    }

    if (room.lastBroadcastSeq === null || snapshotSeq > room.lastBroadcastSeq) {
      room.lastBroadcastSeq = snapshotSeq;
    }

    const missedOps = session.bufferedWhileHello
      .filter((opMsg) => opMsg.seq > snapshotSeq)
      .sort((a, b) => a.seq - b.seq);

    session.bufferedWhileHello = [];
    session.loadingHello = false;

    for (const opMsg of missedOps) {
      session.send(opMsg);
    }
  }

  leave(session: RoomSession): void {
    const boardId = session.boardId;
    if (!boardId) {
      return;
    }
    session.boardId = null;
    session.loadingHello = false;
    session.bufferedWhileHello = [];

    const room = this.rooms.get(boardId);
    if (!room) {
      return;
    }
    room.sessions.delete(session);
    this.cleanupRoomIfEmpty(boardId);
  }

  beginCommit(boardId: string): void {
    const room = this.getOrCreateRoom(boardId);
    room.inFlightCommits += 1;
  }

  endCommit(boardId: string): void {
    const room = this.rooms.get(boardId);
    if (!room) {
      return;
    }
    room.inFlightCommits = Math.max(0, room.inFlightCommits - 1);
    this.flushPendingOps(boardId, room);
  }

  publishCommittedOp(boardId: string, opMsg: ServerOpMessage): void {
    const room = this.getOrCreateRoom(boardId);
    room.pendingOps.set(opMsg.seq, opMsg);
    this.flushPendingOps(boardId, room);
  }

  broadcastMessage(boardId: string, message: ServerMessage): void {
    const room = this.rooms.get(boardId);
    if (!room) {
      return;
    }
    this.broadcastToRoom(room, message);
  }

  notifyMemberRoleChanged(boardId: string, userId: string, role: BoardRole): void {
    const room = this.rooms.get(boardId);
    if (!room) {
      return;
    }
    for (const session of room.sessions) {
      if (session.userId === userId) {
        session.role = role;
      }
    }
    this.broadcastToRoom(room, {
      type: 'member',
      userId,
      role
    });
  }

  notifyMemberRemoved(boardId: string, userId: string): void {
    const room = this.rooms.get(boardId);
    if (!room) {
      return;
    }
    const targets: RoomSession[] = [];
    for (const session of room.sessions) {
      if (session.userId === userId) {
        targets.push(session);
      } else if (!session.loadingHello) {
        session.send({
          type: 'member',
          userId,
          removed: true
        });
      }
    }

    for (const target of targets) {
      target.send({
        type: 'member',
        userId,
        removed: true
      });
      this.leave(target);
      target.close(4003, 'Removed from board');
    }
  }

  getRoomSessionCount(boardId: string): number {
    return this.rooms.get(boardId)?.sessions.size ?? 0;
  }

  getAllSessions(): RoomSession[] {
    const all: RoomSession[] = [];
    for (const room of this.rooms.values()) {
      for (const session of room.sessions) {
        all.push(session);
      }
    }
    return all;
  }
}
