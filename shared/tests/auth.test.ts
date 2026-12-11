import { describe, expect, it } from 'vitest';
import {
  authResponseSchema,
  loginInputSchema,
  MAX_DISPLAY_NAME_LENGTH,
  registerInputSchema,
  wsTicketResponseSchema
} from '../src/index.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const NOW = '2026-12-11T12:00:00.000Z';

describe('auth schemas', () => {
  it('accepts valid register, login, auth response, and ws-ticket payloads', () => {
    expect(
      registerInputSchema.parse({
        email: '  Sid@Tandem.dev ',
        password: 'correct-horse-battery',
        displayName: 'Sid'
      })
    ).toEqual({
      email: 'sid@tandem.dev',
      password: 'correct-horse-battery',
      displayName: 'Sid'
    });

    expect(
      loginInputSchema.parse({
        email: 'Sid@Tandem.dev',
        password: 'p'
      })
    ).toEqual({
      email: 'sid@tandem.dev',
      password: 'p'
    });

    expect(
      authResponseSchema.parse({
        token: 'jwt-token',
        user: {
          id: USER_ID,
          email: 'sid@tandem.dev',
          displayName: 'Sid',
          createdAt: NOW
        }
      })
    ).toEqual({
      token: 'jwt-token',
      user: {
        id: USER_ID,
        email: 'sid@tandem.dev',
        displayName: 'Sid',
        createdAt: NOW
      }
    });

    expect(
      wsTicketResponseSchema.parse({
        ticket: 'opaque-ticket',
        expiresAt: NOW
      })
    ).toEqual({
      ticket: 'opaque-ticket',
      expiresAt: NOW
    });
  });

  it('rejects weak passwords, invalid emails, overlong names, and unknown fields', () => {
    expect(() =>
      registerInputSchema.parse({
        email: 'not-an-email',
        password: 'correct-horse-battery',
        displayName: 'Sid'
      })
    ).toThrow();

    expect(() =>
      registerInputSchema.parse({
        email: 'sid@tandem.dev',
        password: 'short',
        displayName: 'Sid'
      })
    ).toThrow();

    expect(() =>
      registerInputSchema.parse({
        email: 'sid@tandem.dev',
        password: 'correct-horse-battery',
        displayName: 'x'.repeat(MAX_DISPLAY_NAME_LENGTH + 1)
      })
    ).toThrow();

    expect(() =>
      loginInputSchema.parse({
        email: 'sid@tandem.dev',
        password: ''
      })
    ).toThrow();

    expect(() =>
      registerInputSchema.parse({
        email: 'sid@tandem.dev',
        password: 'correct-horse-battery',
        displayName: 'Sid',
        role: 'admin'
      })
    ).toThrow();
  });
});
