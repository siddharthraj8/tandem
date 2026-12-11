import { z } from 'zod';

export const APP_NAME = 'Tandem';

export const apiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string()
  })
});

export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>;

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
  database: z.literal('ok')
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export * from './limits.js';
export * from './ops.js';
export * from './messages.js';
export * from './auth.js';
export * from './boards.js';
export * from './ordering.js';
export * from './applyOp.js';
