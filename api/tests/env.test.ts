import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';

const VALID_JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-chars';

describe('loadEnv', () => {
  it('parses valid environment variables and applies defaults', () => {
    const config = loadEnv({
      DATABASE_URL: 'postgres://tandem:tandem@localhost:5433/tandem',
      JWT_SECRET: VALID_JWT_SECRET
    });

    expect(config).toEqual({
      NODE_ENV: 'development',
      PORT: 3000,
      DATABASE_URL: 'postgres://tandem:tandem@localhost:5433/tandem',
      JWT_SECRET: VALID_JWT_SECRET,
      JWT_EXPIRES_IN: '7d',
      CORS_ORIGIN: 'http://localhost:5173',
      LOG_LEVEL: 'info'
    });
  });

  it('rejects missing or non-postgres DATABASE_URL', () => {
    expect(() => loadEnv({ JWT_SECRET: VALID_JWT_SECRET })).toThrow(
      /Invalid environment configuration/
    );
    expect(() =>
      loadEnv({ DATABASE_URL: 'mysql://localhost/db', JWT_SECRET: VALID_JWT_SECRET })
    ).toThrow(/DATABASE_URL must be a Postgres connection string/);
  });

  it('rejects missing or short JWT_SECRET and out-of-range ports', () => {
    expect(() =>
      loadEnv({
        DATABASE_URL: 'postgres://tandem:tandem@localhost:5433/tandem'
      })
    ).toThrow(/JWT_SECRET/);

    expect(() =>
      loadEnv({
        DATABASE_URL: 'postgres://tandem:tandem@localhost:5433/tandem',
        JWT_SECRET: 'too-short'
      })
    ).toThrow(/JWT_SECRET/);

    expect(() =>
      loadEnv({
        DATABASE_URL: 'postgres://tandem:tandem@localhost:5433/tandem',
        JWT_SECRET: VALID_JWT_SECRET,
        PORT: '70000'
      })
    ).toThrow(/Invalid environment configuration/);
  });
});
