import { apiErrorBodySchema } from '@tandem/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createLogger } from '../src/lib/logger.js';

const TEST_JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-chars';

describe('REST rate limiting and multi-origin CORS', () => {
  it('enforces 429 RATE_LIMITED with Retry-After and resets after window while sparing /health', async () => {
    let nowMs = 10_000;
    const logger = createLogger({ level: 'silent' });
    const app = createApp({
      logger,
      corsOrigin: 'https://app.example.com, http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET,
      checkDatabase: async () => {},
      rateLimits: {
        authMaxRequests: 2,
        apiMaxRequests: 2,
        windowMs: 10_000,
        now: () => nowMs
      }
    });

    const corsRes = await request(app)
      .get('/health')
      .set('Origin', 'http://localhost:5173');
    expect(corsRes.status).toBe(200);
    expect(corsRes.headers['access-control-allow-origin']).toBe('http://localhost:5173');

    const a1 = await request(app).post('/auth/login').send({ email: 'a@b.com', password: 'password123' });
    expect(a1.status).toBe(503);
    const a2 = await request(app).post('/auth/login').send({ email: 'a@b.com', password: 'password123' });
    expect(a2.status).toBe(503);
    const a3 = await request(app).post('/auth/login').send({ email: 'a@b.com', password: 'password123' });
    expect(a3.status).toBe(429);
    expect(a3.headers['retry-after']).toBe('10');
    expect(apiErrorBodySchema.parse(a3.body).error.code).toBe('RATE_LIMITED');

    const healthDuringLimit = await request(app).get('/health');
    expect(healthDuringLimit.status).toBe(200);

    const b1 = await request(app).get('/boards');
    expect(b1.status).toBe(401);
    const b2 = await request(app).get('/boards');
    expect(b2.status).toBe(401);
    const b3 = await request(app).get('/boards');
    expect(b3.status).toBe(429);
    expect(apiErrorBodySchema.parse(b3.body).error.code).toBe('RATE_LIMITED');

    nowMs += 10_001;
    const afterWindow = await request(app).get('/boards');
    expect(afterWindow.status).toBe(401);
  });
});
