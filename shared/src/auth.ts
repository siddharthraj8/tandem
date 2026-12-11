import { z } from 'zod';
import { MAX_DISPLAY_NAME_LENGTH } from './limits.js';
import { uuidSchema } from './ops.js';

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const passwordSchema = z.string().min(8).max(128);
export const displayNameSchema = z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH);

export const userSummarySchema = z
  .object({
    id: uuidSchema,
    email: emailSchema,
    displayName: displayNameSchema,
    createdAt: z.string().datetime()
  })
  .strict();

export type UserSummary = z.infer<typeof userSummarySchema>;

export const registerInputSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    displayName: displayNameSchema
  })
  .strict();

export type RegisterInput = z.infer<typeof registerInputSchema>;

export const loginInputSchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1).max(128)
  })
  .strict();

export type LoginInput = z.infer<typeof loginInputSchema>;

export const authResponseSchema = z
  .object({
    token: z.string().min(1),
    user: userSummarySchema
  })
  .strict();

export type AuthResponse = z.infer<typeof authResponseSchema>;

export const wsTicketResponseSchema = z
  .object({
    ticket: z.string().min(1),
    expiresAt: z.string().datetime()
  })
  .strict();

export type WsTicketResponse = z.infer<typeof wsTicketResponseSchema>;
