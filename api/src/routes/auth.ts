import {
  loginInputSchema,
  registerInputSchema,
  type AuthResponse,
  type WsTicketResponse
} from '@tandem/shared';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { DbClient } from '../db/client.js';
import { conflict, serviceUnavailable, unauthorized } from '../lib/errors.js';
import { getAuthUser } from '../middleware/requireAuth.js';
import type { JwtService } from '../services/auth/jwt.js';
import { hashPassword, verifyPassword } from '../services/auth/password.js';
import type { WsTicketStore } from '../services/auth/wsTickets.js';

export interface CreateAuthRouterOptions {
  sql?: DbClient;
  jwtService: JwtService;
  wsTicketStore: WsTicketStore;
  requireAuth: RequestHandler;
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  created_at: Date;
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === '23505';
}

export function createAuthRouter(options: CreateAuthRouterOptions): Router {
  const router = Router();

  function getSql(): DbClient {
    if (!options.sql) {
      throw serviceUnavailable('Database unavailable');
    }
    return options.sql;
  }

  router.post('/auth/register', async (req: Request, res: Response) => {
    const input = registerInputSchema.parse(req.body);
    const sql = getSql();
    const passwordHash = await hashPassword(input.password);

    let inserted: Omit<UserRow, 'password_hash'> | undefined;
    try {
      const rows = await sql<Omit<UserRow, 'password_hash'>[]>`
        INSERT INTO users (email, password_hash, display_name)
        VALUES (${input.email}, ${passwordHash}, ${input.displayName})
        RETURNING id, email, display_name, created_at
      `;
      inserted = rows[0];
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw conflict('Email already registered', 'EMAIL_TAKEN');
      }
      throw err;
    }

    if (!inserted) {
      throw new Error('User insert did not return a row');
    }

    const user = {
      id: inserted.id,
      email: inserted.email,
      displayName: inserted.display_name,
      createdAt: inserted.created_at.toISOString()
    };

    const token = await options.jwtService.sign({
      id: user.id,
      email: user.email,
      displayName: user.displayName
    });

    const response: AuthResponse = { token, user };
    res.status(201).json(response);
  });

  router.post('/auth/login', async (req: Request, res: Response) => {
    const input = loginInputSchema.parse(req.body);
    const sql = getSql();

    const rows = await sql<UserRow[]>`
      SELECT id, email, password_hash, display_name, created_at
      FROM users
      WHERE email = ${input.email}
    `;
    const row = rows[0];
    if (!row) {
      throw unauthorized('Invalid email or password');
    }

    const matches = await verifyPassword(row.password_hash, input.password);
    if (!matches) {
      throw unauthorized('Invalid email or password');
    }

    const user = {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      createdAt: row.created_at.toISOString()
    };

    const token = await options.jwtService.sign({
      id: user.id,
      email: user.email,
      displayName: user.displayName
    });

    const response: AuthResponse = { token, user };
    res.status(200).json(response);
  });

  router.post('/ws-ticket', options.requireAuth, (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const ticket: WsTicketResponse = options.wsTicketStore.issue(user.id);
    res.status(200).json(ticket);
  });

  return router;
}
