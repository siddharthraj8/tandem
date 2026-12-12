import { randomUUID } from 'node:crypto';
import type { BoardState, ServerMessage } from '@tandem/shared';
import type { DbClient } from '../../db/client.js';
import type { Logger } from '../../lib/logger.js';
import type { PresenceManager } from '../../ws/presence.js';
import type { RoomManager, RoomSession } from '../../ws/rooms.js';
import { loadBoardSnapshot } from '../boards/stateService.js';
import { createOpEngine } from '../ops/opEngine.js';
import { findDemoBotUserId } from './demoService.js';

export interface DemoBotManagerOptions {
  sql: DbClient;
  rooms: RoomManager;
  presence: PresenceManager;
  logger: Logger;
  stepIntervalMs?: number;
  previewHoldMs?: number;
}

interface ActiveBoardBot {
  boardId: string;
  botUserId: string;
  session: RoomSession;
  humans: Set<string>;
  timer: ReturnType<typeof setTimeout> | null;
  phaseTimer: ReturnType<typeof setTimeout> | null;
  stepIndex: number;
  stopped: boolean;
}

export class DemoBotManager {
  private readonly sql: DbClient;
  private readonly rooms: RoomManager;
  private readonly presence: PresenceManager;
  private readonly logger: Logger;
  private readonly opEngine: ReturnType<typeof createOpEngine>;
  private readonly stepIntervalMs: number;
  private readonly previewHoldMs: number;
  private readonly activeBoards = new Map<string, ActiveBoardBot>();
  private cachedBotUserId: string | null | undefined = undefined;
  private closed = false;

  constructor(options: DemoBotManagerOptions) {
    this.sql = options.sql;
    this.rooms = options.rooms;
    this.presence = options.presence;
    this.logger = options.logger;
    this.opEngine = createOpEngine(options.sql);
    this.stepIntervalMs = options.stepIntervalMs ?? 4_500;
    this.previewHoldMs = options.previewHoldMs ?? 1_200;
  }

  private async resolveBotUserId(): Promise<string | null> {
    if (this.cachedBotUserId) {
      return this.cachedBotUserId;
    }
    const found = await findDemoBotUserId(this.sql);
    if (found) {
      this.cachedBotUserId = found;
    }
    return found;
  }

  private pickNextBotMove(
    state: BoardState,
    stepIndex: number
  ): { cardId: string; title: string; toColumnId: string; afterCardId: string | null } | null {
    if (state.columnOrder.length < 2) {
      return null;
    }
    const allCardIds: string[] = [];
    for (const colId of state.columnOrder) {
      const colCards = state.cardOrderByColumn[colId] ?? [];
      for (const cardId of colCards) {
        allCardIds.push(cardId);
      }
    }
    if (allCardIds.length === 0) {
      return null;
    }

    const cardId = allCardIds[stepIndex % allCardIds.length]!;
    const card = state.cardsById[cardId];
    if (!card) {
      return null;
    }

    const sourceColIdx = state.columnOrder.indexOf(card.columnId);
    const nextColIdx = (Math.max(0, sourceColIdx) + 1) % state.columnOrder.length;
    const toColumnId = state.columnOrder[nextColIdx]!;
    if (toColumnId === card.columnId) {
      return null;
    }
    const targetCards = state.cardOrderByColumn[toColumnId] ?? [];
    const afterCardId = targetCards.length > 0 ? (targetCards[0] ?? null) : null;

    return {
      cardId: card.id,
      title: card.title,
      toColumnId,
      afterCardId
    };
  }

  private clearBotTimers(bot: ActiveBoardBot): void {
    if (bot.timer !== null) {
      clearTimeout(bot.timer);
      bot.timer = null;
    }
    if (bot.phaseTimer !== null) {
      clearTimeout(bot.phaseTimer);
      bot.phaseTimer = null;
    }
  }

  private scheduleNextCycle(bot: ActiveBoardBot, delayMs: number): void {
    if (this.closed || bot.stopped || bot.humans.size === 0) {
      return;
    }
    bot.timer = setTimeout(() => {
      bot.timer = null;
      void this.runCycle(bot);
    }, delayMs);
    bot.timer.unref();
  }

  private async runCycle(bot: ActiveBoardBot): Promise<void> {
    if (this.closed || bot.stopped || bot.humans.size === 0) {
      return;
    }

    try {
      const snapshot = await loadBoardSnapshot(this.sql, bot.boardId, bot.botUserId);
      if (this.closed || bot.stopped || bot.humans.size === 0) {
        return;
      }

      const movePlan = this.pickNextBotMove(snapshot.state, bot.stepIndex);
      bot.stepIndex += 1;
      if (!movePlan) {
        this.scheduleNextCycle(bot, this.stepIntervalMs);
        return;
      }

      const useEditingFirst = bot.stepIndex % 2 === 1;
      if (useEditingFirst) {
        this.presence.updateSession(bot.boardId, bot.session, {
          editingCardId: movePlan.cardId,
          drag: null
        });
      } else {
        this.presence.updateSession(bot.boardId, bot.session, {
          editingCardId: null,
          drag: {
            cardId: movePlan.cardId,
            columnId: movePlan.toColumnId,
            afterCardId: movePlan.afterCardId
          }
        });
      }

      bot.phaseTimer = setTimeout(() => {
        bot.phaseTimer = null;
        void this.finishCycle(bot, movePlan, useEditingFirst);
      }, this.previewHoldMs);
      bot.phaseTimer.unref();
    } catch (err) {
      this.logger.warn('demo_bot_cycle_error', {
        boardId: bot.boardId,
        error: err
      });
      this.scheduleNextCycle(bot, this.stepIntervalMs);
    }
  }

  private async finishCycle(
    bot: ActiveBoardBot,
    movePlan: { cardId: string; title: string; toColumnId: string; afterCardId: string | null },
    wasEditingFirst: boolean
  ): Promise<void> {
    if (this.closed || bot.stopped || bot.humans.size === 0) {
      return;
    }

    try {
      if (wasEditingFirst) {
        this.presence.updateSession(bot.boardId, bot.session, {
          editingCardId: null,
          drag: {
            cardId: movePlan.cardId,
            columnId: movePlan.toColumnId,
            afterCardId: movePlan.afterCardId
          }
        });
        await new Promise<void>((resolve) => {
          bot.phaseTimer = setTimeout(() => {
            bot.phaseTimer = null;
            resolve();
          }, this.previewHoldMs);
          bot.phaseTimer.unref();
        });
        if (this.closed || bot.stopped || bot.humans.size === 0) {
          return;
        }
      }

      this.rooms.beginCommit(bot.boardId);
      try {
        const result = await this.opEngine.applyClientOp({
          boardId: bot.boardId,
          actorId: bot.botUserId,
          opId: randomUUID(),
          op: {
            type: 'card.move',
            cardId: movePlan.cardId,
            toColumnId: movePlan.toColumnId,
            afterCardId: movePlan.afterCardId,
            title: movePlan.title
          }
        });

        this.presence.updateSession(bot.boardId, bot.session, {
          editingCardId: null,
          drag: null
        });

        if (result.kind === 'applied' && !result.duplicate) {
          this.rooms.publishCommittedOp(bot.boardId, {
            type: 'op',
            seq: result.seq,
            opId: result.opId,
            actorId: result.actorId,
            op: result.op,
            createdAt: result.createdAt
          });
        }
      } finally {
        this.rooms.endCommit(bot.boardId);
      }
    } catch (err) {
      this.logger.warn('demo_bot_commit_error', {
        boardId: bot.boardId,
        error: err
      });
    } finally {
      this.scheduleNextCycle(bot, this.stepIntervalMs);
    }
  }

  async handleHumanJoin(session: RoomSession, boardId: string): Promise<void> {
    if (this.closed) {
      return;
    }

    const existing = this.activeBoards.get(boardId);
    if (existing) {
      existing.humans.add(session.id);
      return;
    }

    const botUserId = await this.resolveBotUserId();
    if (!botUserId || session.userId === botUserId || this.closed) {
      return;
    }

    const memberRows = await this.sql<{ user_id: string }[]>`
      SELECT user_id
      FROM board_members
      WHERE board_id = ${boardId} AND user_id = ${botUserId}
      LIMIT 1
    `;
    if (memberRows.length === 0 || this.closed) {
      return;
    }

    const currentHumanIds = this.rooms
      .getAllSessions()
      .filter((s) => s.boardId === boardId && s.userId !== botUserId)
      .map((s) => s.id);
    if (!currentHumanIds.includes(session.id)) {
      return;
    }

    const recheck = this.activeBoards.get(boardId);
    if (recheck) {
      recheck.humans.add(session.id);
      return;
    }

    const botSession: RoomSession = {
      id: `demo-bot:${boardId}`,
      userId: botUserId,
      boardId,
      role: 'editor',
      loadingHello: false,
      bufferedWhileHello: [],
      send: (_message: ServerMessage) => {},
      close: () => {}
    };

    const bot: ActiveBoardBot = {
      boardId,
      botUserId,
      session: botSession,
      humans: new Set(currentHumanIds),
      timer: null,
      phaseTimer: null,
      stepIndex: 0,
      stopped: false
    };
    this.activeBoards.set(boardId, bot);
    this.presence.joinSession(boardId, botSession);
    this.scheduleNextCycle(bot, 1_500);
  }

  handleHumanLeave(session: RoomSession, boardId: string): void {
    const bot = this.activeBoards.get(boardId);
    if (!bot) {
      return;
    }
    bot.humans.delete(session.id);
    if (bot.humans.size === 0) {
      bot.stopped = true;
      this.clearBotTimers(bot);
      this.activeBoards.delete(boardId);
      this.presence.leaveSession(boardId, bot.session.id, bot.botUserId);
    }
  }

  close(): void {
    this.closed = true;
    for (const bot of this.activeBoards.values()) {
      bot.stopped = true;
      this.clearBotTimers(bot);
      this.presence.leaveSession(bot.boardId, bot.session.id, bot.botUserId);
    }
    this.activeBoards.clear();
  }
}
