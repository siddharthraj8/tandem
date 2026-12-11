import { describe, expect, it } from 'vitest';
import { APP_NAME, apiErrorBodySchema, healthResponseSchema } from '../src/index.js';

describe('shared package smoke contract', () => {
  it('exports app name and validates health and error payloads', () => {
    expect(APP_NAME).toBe('Tandem');

    expect(
      healthResponseSchema.parse({
        status: 'ok',
        service: APP_NAME,
        database: 'ok'
      })
    ).toEqual({
      status: 'ok',
      service: 'Tandem',
      database: 'ok'
    });

    expect(
      apiErrorBodySchema.parse({
        error: {
          code: 'NOT_FOUND',
          message: 'Route not found',
          requestId: 'req-123'
        }
      })
    ).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
        requestId: 'req-123'
      }
    });
  });
});
