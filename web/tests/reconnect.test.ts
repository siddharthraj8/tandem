import { describe, expect, it } from 'vitest';
import {
  INITIAL_RECONNECT_STATE,
  computeReconnectDelayMs,
  transitionReconnectState
} from '../src/net/reconnect';

describe('computeReconnectDelayMs', () => {
  it('grows exponentially from 500ms with +/-25% jitter', () => {
    expect(computeReconnectDelayMs(0, 0.5)).toBe(500);
    expect(computeReconnectDelayMs(0, 0)).toBe(375);
    expect(computeReconnectDelayMs(0, 1)).toBe(625);

    expect(computeReconnectDelayMs(1, 0.5)).toBe(1000);
    expect(computeReconnectDelayMs(1, 0)).toBe(750);
    expect(computeReconnectDelayMs(1, 1)).toBe(1250);

    expect(computeReconnectDelayMs(2, 0.5)).toBe(2000);
    expect(computeReconnectDelayMs(3, 0.5)).toBe(4000);
  });

  it('caps reconnect delay at 10000ms', () => {
    for (let attempt = 0; attempt <= 12; attempt += 1) {
      expect(computeReconnectDelayMs(attempt, 0)).toBeGreaterThanOrEqual(375);
      expect(computeReconnectDelayMs(attempt, 1)).toBeLessThanOrEqual(10000);
    }
    expect(computeReconnectDelayMs(10, 1)).toBe(10000);
  });
});

describe('transitionReconnectState', () => {
  it('transitions through connect, open, online disconnects, and stop', () => {
    const connecting = transitionReconnectState(INITIAL_RECONNECT_STATE, { type: 'CONNECT' });
    expect(connecting).toEqual({ status: 'connecting', attempt: 0 });

    const connected = transitionReconnectState(connecting, { type: 'OPEN' });
    expect(connected).toEqual({ status: 'connected', attempt: 0 });

    const firstDrop = transitionReconnectState(connected, {
      type: 'DISCONNECT',
      browserOnline: true
    });
    expect(firstDrop).toEqual({ status: 'reconnecting', attempt: 1 });

    const secondDrop = transitionReconnectState(firstDrop, {
      type: 'DISCONNECT',
      browserOnline: true
    });
    expect(secondDrop).toEqual({ status: 'reconnecting', attempt: 2 });

    const recovered = transitionReconnectState(secondDrop, { type: 'OPEN' });
    expect(recovered).toEqual({ status: 'connected', attempt: 0 });

    const stopped = transitionReconnectState(recovered, { type: 'STOP' });
    expect(stopped).toEqual({ status: 'idle', attempt: 0 });
  });

  it('transitions to offline when browser loses connectivity and resumes when back online', () => {
    const connected = { status: 'connected' as const, attempt: 0 };

    const offlineOnDrop = transitionReconnectState(connected, {
      type: 'DISCONNECT',
      browserOnline: false
    });
    expect(offlineOnDrop.status).toBe('offline');

    const offlineDirect = transitionReconnectState(connected, { type: 'BROWSER_OFFLINE' });
    expect(offlineDirect.status).toBe('offline');

    const backOnline = transitionReconnectState(offlineDirect, { type: 'BROWSER_ONLINE' });
    expect(['connecting', 'reconnecting']).toContain(backOnline.status);
  });
});
