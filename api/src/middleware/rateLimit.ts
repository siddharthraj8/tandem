import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { tooManyRequests } from '../lib/errors.js';
import { createSlidingWindowLimiter, type SlidingWindowLimiter } from '../ws/rateLimit.js';

export interface RestRateLimitOptions {
  maxRequests: number;
  windowMs: number;
  now?: () => number;
  keyPrefix?: string;
}

interface BucketEntry {
  limiter: SlidingWindowLimiter;
  lastSeenMs: number;
}

export function createRestRateLimitMiddleware(options: RestRateLimitOptions): RequestHandler {
  const { maxRequests, windowMs, now = () => Date.now(), keyPrefix = 'rest' } = options;
  const buckets = new Map<string, BucketEntry>();
  const retryAfterSeconds = String(Math.max(1, Math.ceil(windowMs / 1000)));
  let requestCounter = 0;

  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method === 'OPTIONS') {
      next();
      return;
    }

    const nowMs = now();
    requestCounter += 1;
    if (requestCounter % 256 === 0) {
      for (const [key, entry] of buckets) {
        if (nowMs - entry.lastSeenMs > windowMs) {
          buckets.delete(key);
        }
      }
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${clientIp}`;
    let entry = buckets.get(key);
    if (!entry) {
      entry = {
        limiter: createSlidingWindowLimiter(maxRequests, windowMs),
        lastSeenMs: nowMs
      };
      buckets.set(key, entry);
    }
    entry.lastSeenMs = nowMs;

    if (!entry.limiter.tryAcquire(nowMs)) {
      res.setHeader('Retry-After', retryAfterSeconds);
      next(tooManyRequests('Too many requests. Try again shortly.'));
      return;
    }

    next();
  };
}
