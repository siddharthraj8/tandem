import type { NextFunction, Request, Response } from 'express';
import { unauthorized } from '../lib/errors.js';
import type { AuthenticatedUser, JwtService } from '../services/auth/jwt.js';

declare module 'express-serve-static-core' {
  interface Request {
    authUser?: AuthenticatedUser;
  }
}

const BEARER_PATTERN = /^Bearer\s+(\S+)$/i;

export function getAuthUser(req: Request): AuthenticatedUser {
  if (!req.authUser) {
    throw unauthorized();
  }
  return req.authUser;
}

export function createRequireAuthMiddleware(jwtService: JwtService) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const header = req.header('authorization');
    if (!header) {
      next(unauthorized());
      return;
    }

    const match = BEARER_PATTERN.exec(header.trim());
    const token = match?.[1];
    if (!token) {
      next(unauthorized());
      return;
    }

    const user = await jwtService.verify(token);
    if (!user) {
      next(unauthorized('Invalid or expired token'));
      return;
    }

    req.authUser = user;
    next();
  };
}
