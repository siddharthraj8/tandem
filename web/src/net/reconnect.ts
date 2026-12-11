import { WS_RECONNECT_BASE_DELAY_MS, WS_RECONNECT_MAX_DELAY_MS } from '@tandem/shared';

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface ReconnectMachineState {
  status: ConnectionStatus;
  attempt: number;
}

export type ReconnectEvent =
  | { type: 'CONNECT' }
  | { type: 'OPEN' }
  | { type: 'DISCONNECT'; browserOnline: boolean }
  | { type: 'BROWSER_ONLINE' }
  | { type: 'BROWSER_OFFLINE' }
  | { type: 'STOP' };

export const INITIAL_RECONNECT_STATE: ReconnectMachineState = {
  status: 'idle',
  attempt: 0
};

export function computeReconnectDelayMs(
  attempt: number,
  randomUnit: number = Math.random()
): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const exponential = Math.min(
    WS_RECONNECT_MAX_DELAY_MS,
    WS_RECONNECT_BASE_DELAY_MS * 2 ** safeAttempt
  );
  const clampedRandom = Math.min(1, Math.max(0, randomUnit));
  const jitterFactor = 0.75 + 0.5 * clampedRandom;
  return Math.min(WS_RECONNECT_MAX_DELAY_MS, Math.round(exponential * jitterFactor));
}

export function transitionReconnectState(
  state: ReconnectMachineState,
  event: ReconnectEvent
): ReconnectMachineState {
  switch (event.type) {
    case 'CONNECT':
      return {
        status: state.status === 'reconnecting' ? 'reconnecting' : 'connecting',
        attempt: state.attempt
      };
    case 'OPEN':
      return {
        status: 'connected',
        attempt: 0
      };
    case 'DISCONNECT':
      return {
        status: event.browserOnline ? 'reconnecting' : 'offline',
        attempt: state.attempt + 1
      };
    case 'BROWSER_OFFLINE':
      return {
        status: 'offline',
        attempt: state.attempt
      };
    case 'BROWSER_ONLINE':
      return {
        status: state.status === 'offline' ? 'reconnecting' : state.status,
        attempt: 0
      };
    case 'STOP':
      return INITIAL_RECONNECT_STATE;
  }
}
