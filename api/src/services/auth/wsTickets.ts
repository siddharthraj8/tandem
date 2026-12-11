import { createHash, randomBytes } from 'node:crypto';
import { WS_TICKET_TTL_MS, type WsTicketResponse } from '@tandem/shared';

interface StoredTicket {
  userId: string;
  expiresAtMs: number;
}

export interface WsTicketStore {
  issue(userId: string): WsTicketResponse;
  consume(ticket: string): { userId: string } | null;
  size(): number;
}

export interface CreateWsTicketStoreOptions {
  ttlMs?: number;
  now?: () => number;
}

function hashTicket(rawTicket: string): string {
  return createHash('sha256').update(rawTicket).digest('hex');
}

export function createWsTicketStore(options: CreateWsTicketStoreOptions = {}): WsTicketStore {
  const ttlMs = options.ttlMs ?? WS_TICKET_TTL_MS;
  const now = options.now ?? Date.now;
  const entries = new Map<string, StoredTicket>();

  function pruneExpired(currentTimeMs: number): void {
    for (const [key, entry] of entries) {
      if (entry.expiresAtMs <= currentTimeMs) {
        entries.delete(key);
      }
    }
  }

  return {
    issue(userId: string): WsTicketResponse {
      const currentTimeMs = now();
      pruneExpired(currentTimeMs);

      const ticket = randomBytes(32).toString('base64url');
      const expiresAtMs = currentTimeMs + ttlMs;
      entries.set(hashTicket(ticket), { userId, expiresAtMs });

      return {
        ticket,
        expiresAt: new Date(expiresAtMs).toISOString()
      };
    },

    consume(ticket: string): { userId: string } | null {
      const currentTimeMs = now();
      pruneExpired(currentTimeMs);

      const tokenHash = hashTicket(ticket);
      const entry = entries.get(tokenHash);
      if (!entry) {
        return null;
      }
      entries.delete(tokenHash);

      if (entry.expiresAtMs <= currentTimeMs) {
        return null;
      }
      return { userId: entry.userId };
    },

    size(): number {
      pruneExpired(now());
      return entries.size;
    }
  };
}
