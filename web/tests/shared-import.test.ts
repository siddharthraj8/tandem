import { APP_NAME, healthResponseSchema } from '@tandem/shared';
import { describe, expect, it } from 'vitest';

describe('web workspace shared import', () => {
  it('imports contracts from @tandem/shared', () => {
    const parsed = healthResponseSchema.parse({
      status: 'ok',
      service: APP_NAME,
      database: 'ok'
    });
    expect(parsed.service).toBe('Tandem');
  });
});
