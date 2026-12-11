import { describe, expect, it } from 'vitest';
import { createLogger } from '../src/lib/logger.js';

describe('createLogger', () => {
  it('redacts sensitive keys and connection credentials from logs', () => {
    const lines: string[] = [];
    const logger = createLogger({
      level: 'debug',
      write: (line) => lines.push(line)
    });

    logger.info('auth_attempt', {
      userId: 'user-1',
      password: 'plain-password',
      password_hash: 'hash',
      inviteToken: 'secret-invite',
      path: '/invites/raw-secret-token-123/accept',
      nested: {
        ticket: 'ws-ticket',
        authorization: 'Bearer abc.def.ghi',
        dsn: 'postgres://tandem:supersecret@localhost:5432/tandem'
      }
    });

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(parsed.userId).toBe('user-1');
    expect(parsed.password).toBe('[REDACTED]');
    expect(parsed.password_hash).toBe('[REDACTED]');
    expect(parsed.inviteToken).toBe('[REDACTED]');
    expect(parsed.path).toBe('/invites/[REDACTED]/accept');
    expect(parsed.nested).toEqual({
      ticket: '[REDACTED]',
      authorization: '[REDACTED]',
      dsn: 'postgres://[REDACTED]@localhost:5432/tandem'
    });
  });

  it('respects minimum log level', () => {
    const lines: string[] = [];
    const logger = createLogger({
      level: 'warn',
      write: (line) => lines.push(line)
    });

    logger.info('ignored_event');
    logger.warn('kept_event');

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!).event).toBe('kept_event');
  });
});
