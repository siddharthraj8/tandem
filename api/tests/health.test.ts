import { APP_NAME, apiErrorBodySchema, healthResponseSchema } from '@tandem/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { badRequest } from '../src/lib/errors.js';
import { createLogger } from '../src/lib/logger.js';

const TEST_JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-chars';

describe('API health, request-id logging, and error handler', () => {
  it('returns 200 on /health and echoes valid x-request-id', async () => {
    const logs: string[] = [];
    const logger = createLogger({
      level: 'info',
      write: (line) => logs.push(line)
    });

    const app = createApp({
      logger,
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET,
      checkDatabase: async () => {}
    });

    const response = await request(app)
      .get('/health?ticket=do-not-log-me')
      .set('X-Request-Id', 'req-health-1');

    expect(response.status).toBe(200);
    expect(response.headers['x-request-id']).toBe('req-health-1');
    expect(healthResponseSchema.parse(response.body)).toEqual({
      status: 'ok',
      service: APP_NAME,
      database: 'ok'
    });

    expect(logs).toHaveLength(1);
    const logRecord = JSON.parse(logs[0]!) as Record<string, unknown>;
    expect(logRecord.requestId).toBe('req-health-1');
    expect(logRecord.path).toBe('/health');
    expect(logs[0]).not.toContain('do-not-log-me');
  });

  it('returns 503 with standard error shape when database check fails', async () => {
    const logger = createLogger({ level: 'silent' });
    const app = createApp({
      logger,
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET,
      checkDatabase: async () => {
        throw new Error('Connection refused');
      }
    });

    const response = await request(app).get('/health');

    expect(response.status).toBe(503);
    const body = apiErrorBodySchema.parse(response.body);
    expect(body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(body.error.requestId).toBe(response.headers['x-request-id']);
  });

  it('formats 404, AppError, ZodError, malformed JSON, and unexpected errors consistently', async () => {
    const logs: string[] = [];
    const logger = createLogger({
      level: 'error',
      write: (line) => logs.push(line)
    });

    const app = createApp({
      logger,
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET,
      checkDatabase: async () => {},
      registerTestRoutes: (expressApp) => {
        expressApp.get('/app-error', () => {
          throw badRequest('Bad input', 'INVALID_INPUT');
        });
        expressApp.post('/zod-error', (req, res) => {
          z.object({ title: z.string().min(1) }).parse(req.body);
          res.json({ ok: true });
        });
        expressApp.get('/crash', () => {
          throw new Error('Sensitive internal failure');
        });
      }
    });

    const notFoundRes = await request(app).get('/missing-route');
    expect(notFoundRes.status).toBe(404);
    expect(apiErrorBodySchema.parse(notFoundRes.body).error.code).toBe('NOT_FOUND');

    const appErrRes = await request(app).get('/app-error').set('X-Request-Id', 'req-app-err');
    expect(appErrRes.status).toBe(400);
    expect(appErrRes.body).toEqual({
      error: {
        code: 'INVALID_INPUT',
        message: 'Bad input',
        requestId: 'req-app-err'
      }
    });

    const zodErrRes = await request(app).post('/zod-error').send({ title: '' });
    expect(zodErrRes.status).toBe(400);
    expect(apiErrorBodySchema.parse(zodErrRes.body).error.code).toBe('VALIDATION_ERROR');

    const malformedRes = await request(app)
      .post('/zod-error')
      .set('Content-Type', 'application/json')
      .send('{broken');
    expect(malformedRes.status).toBe(400);
    expect(apiErrorBodySchema.parse(malformedRes.body).error.code).toBe('INVALID_JSON');

    const crashRes = await request(app).get('/crash').set('X-Request-Id', 'req-crash');
    expect(crashRes.status).toBe(500);
    expect(crashRes.body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
        requestId: 'req-crash'
      }
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('req-crash');
  });
});
