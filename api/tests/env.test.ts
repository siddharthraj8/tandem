import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';

describe('loadEnv', () => {
  it('parses valid environment variables and applies defaults', () => {
    const config = loadEnv({
      DATABASE_URL: 'postgres://tandem:tandem@localhost:5432/tandem'
    });

    expect(config).toEqual({
      NODE_ENV: 'development',
      PORT: 3000,
      DATABASE_URL: 'postgres://tandem:tandem@localhost:5432/tandem',
      CORS_ORIGIN: 'http://localhost:5173',
      LOG_LEVEL: 'info'
    });
  });

  it('rejects missing or non-postgres DATABASE_URL', () => {
    expect(() => loadEnv({})).toThrow(/Invalid environment configuration/);
    expect(() => loadEnv({ DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      /DATABASE_URL must be a Postgres connection string/
    );
  });

  it('rejects out-of-range ports', () => {
    expect(() =>
      loadEnv({
        DATABASE_URL: 'postgres://tandem:tandem@localhost:5432/tandem',
        PORT: '70000'
      })
    ).toThrow(/Invalid environment configuration/);
  });
});
