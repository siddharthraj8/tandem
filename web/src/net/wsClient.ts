import {
  serverMessageSchema,
  WS_HEARTBEAT_INTERVAL_MS,
  type ClientMessage,
  type ServerMessage
} from '@tandem/shared';
import { fetchWsTicket } from './apiClient';
import { buildWsUrl } from './config';
import {
  computeReconnectDelayMs,
  INITIAL_RECONNECT_STATE,
  transitionReconnectState,
  type ConnectionStatus,
  type ReconnectMachineState
} from './reconnect';

export type { ConnectionStatus } from './reconnect';

export interface TandemWsClientOptions {
  boardId: string;
  getToken: () => string | null;
  getLastSeq: () => number;
  onMessage: (message: ServerMessage) => void;
  onStatusChange: (status: ConnectionStatus) => void;
  onRemoved?: () => void;
}

export class TandemWsClient {
  private readonly options: TandemWsClientOptions;
  private socket: WebSocket | null = null;
  private machine: ReconnectMachineState = INITIAL_RECONNECT_STATE;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private connectInFlight = false;

  constructor(options: TandemWsClientOptions) {
    this.options = options;
  }

  private updateMachine(event: Parameters<typeof transitionReconnectState>[1]): void {
    this.machine = transitionReconnectState(this.machine, event);
    this.options.onStatusChange(this.machine.status);
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private handleOnline = (): void => {
    if (this.stopped) {
      return;
    }
    this.updateMachine({ type: 'BROWSER_ONLINE' });
    this.reconnectNow();
  };

  private handleOffline = (): void => {
    if (this.stopped) {
      return;
    }
    this.updateMachine({ type: 'BROWSER_OFFLINE' });
    this.closeSocketOnly();
  };

  private closeSocketOnly(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    const existing = this.socket;
    this.socket = null;
    if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) {
      existing.close();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer !== null) {
      return;
    }
    const delayMs = computeReconnectDelayMs(Math.max(0, this.machine.attempt - 1));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.openConnection();
    }, delayMs);
  }

  private async openConnection(): Promise<void> {
    if (this.stopped || this.connectInFlight) {
      return;
    }
    const token = this.options.getToken();
    if (!token) {
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.updateMachine({ type: 'BROWSER_OFFLINE' });
      return;
    }

    this.connectInFlight = true;
    this.updateMachine({ type: 'CONNECT' });

    try {
      const { ticket } = await fetchWsTicket(token);
      if (this.stopped) {
        return;
      }

      const socket = new WebSocket(buildWsUrl(ticket));
      this.socket = socket;

      socket.addEventListener('open', () => {
        if (this.stopped || this.socket !== socket) {
          socket.close();
          return;
        }
        this.updateMachine({ type: 'OPEN' });
        this.send({
          type: 'hello',
          boardId: this.options.boardId,
          lastSeq: this.options.getLastSeq()
        });
        this.heartbeatTimer = setInterval(() => {
          this.send({ type: 'ping' });
        }, WS_HEARTBEAT_INTERVAL_MS);
      });

      socket.addEventListener('message', (event) => {
        if (this.stopped || typeof event.data !== 'string') {
          return;
        }
        try {
          const parsed = serverMessageSchema.safeParse(JSON.parse(event.data));
          if (parsed.success) {
            this.options.onMessage(parsed.data);
          }
        } catch {
          return;
        }
      });

      socket.addEventListener('close', (event) => {
        if (this.socket === socket) {
          this.socket = null;
        }
        if (this.heartbeatTimer !== null) {
          clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
        if (this.stopped) {
          return;
        }
        if (event.code === 4003) {
          this.stop();
          this.options.onRemoved?.();
          return;
        }
        const browserOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
        this.updateMachine({ type: 'DISCONNECT', browserOnline });
        if (browserOnline) {
          this.scheduleReconnect();
        }
      });
    } catch {
      if (!this.stopped) {
        const browserOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
        this.updateMachine({ type: 'DISCONNECT', browserOnline });
        if (browserOnline) {
          this.scheduleReconnect();
        }
      }
    } finally {
      this.connectInFlight = false;
    }
  }

  start(): void {
    this.stopped = false;
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline);
      window.addEventListener('offline', this.handleOffline);
    }
    void this.openConnection();
  }

  reconnectNow(): void {
    if (this.stopped) {
      return;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.closeSocketOnly();
    void this.openConnection();
  }

  send(message: ClientMessage): boolean {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.socket.send(JSON.stringify(message));
    return true;
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    this.closeSocketOnly();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline);
      window.removeEventListener('offline', this.handleOffline);
    }
    this.updateMachine({ type: 'STOP' });
  }
}
