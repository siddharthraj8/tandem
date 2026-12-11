import { z } from 'zod';
import {
  MAX_BOARD_TITLE_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_INVITE_USES_DEFAULT,
  MAX_MARKER_INDEX,
  MIN_MARKER_INDEX
} from './limits.js';
import {
  boardRoleSchema,
  committedOpSchema,
  inviteRoleSchema,
  uuidSchema
} from './ops.js';
import { boardStateSchema, seqSchema } from './messages.js';

export const boardTitleSchema = z.string().trim().min(1).max(MAX_BOARD_TITLE_LENGTH);

export const createBoardInputSchema = z
  .object({
    title: boardTitleSchema
  })
  .strict();

export type CreateBoardInput = z.infer<typeof createBoardInputSchema>;

export const renameBoardInputSchema = z
  .object({
    title: boardTitleSchema
  })
  .strict();

export type RenameBoardInput = z.infer<typeof renameBoardInputSchema>;

export const boardListItemSchema = z
  .object({
    id: uuidSchema,
    title: boardTitleSchema,
    ownerId: uuidSchema,
    role: boardRoleSchema,
    markerIndex: z.number().int().min(MIN_MARKER_INDEX).max(MAX_MARKER_INDEX),
    seq: z.number().int().min(0),
    createdAt: z.string().datetime()
  })
  .strict();

export type BoardListItem = z.infer<typeof boardListItemSchema>;

export const updateMemberRoleInputSchema = z
  .object({
    role: inviteRoleSchema
  })
  .strict();

export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleInputSchema>;

export const boardMemberDetailsSchema = z
  .object({
    boardId: uuidSchema,
    userId: uuidSchema,
    displayName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH),
    role: boardRoleSchema,
    markerIndex: z.number().int().min(MIN_MARKER_INDEX).max(MAX_MARKER_INDEX),
    joinedAt: z.string().datetime()
  })
  .strict();

export type BoardMemberDetails = z.infer<typeof boardMemberDetailsSchema>;

export const createInviteInputSchema = z
  .object({
    role: inviteRoleSchema.default('editor'),
    maxUses: z.number().int().min(1).max(100).default(MAX_INVITE_USES_DEFAULT),
    expiresInHours: z.number().int().min(1).max(24 * 30).default(24 * 7)
  })
  .strict();

export type CreateInviteInput = z.infer<typeof createInviteInputSchema>;

export const inviteSummarySchema = z
  .object({
    id: uuidSchema,
    boardId: uuidSchema,
    role: inviteRoleSchema,
    expiresAt: z.string().datetime(),
    maxUses: z.number().int().min(1),
    uses: z.number().int().min(0),
    createdAt: z.string().datetime()
  })
  .strict();

export type InviteSummary = z.infer<typeof inviteSummarySchema>;

export const createInviteResponseSchema = z
  .object({
    invite: inviteSummarySchema,
    token: z.string().min(1)
  })
  .strict();

export type CreateInviteResponse = z.infer<typeof createInviteResponseSchema>;

export const acceptInviteResponseSchema = z
  .object({
    boardId: uuidSchema,
    boardTitle: boardTitleSchema,
    role: inviteRoleSchema,
    markerIndex: z.number().int().min(MIN_MARKER_INDEX).max(MAX_MARKER_INDEX),
    joinedAt: z.string().datetime()
  })
  .strict();

export type AcceptInviteResponse = z.infer<typeof acceptInviteResponseSchema>;

export const boardSnapshotResponseSchema = z
  .object({
    state: boardStateSchema,
    seq: seqSchema
  })
  .strict();

export type BoardSnapshotResponse = z.infer<typeof boardSnapshotResponseSchema>;

export const activityQuerySchema = z
  .object({
    beforeSeq: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50)
  })
  .strict();

export type ActivityQuery = z.infer<typeof activityQuerySchema>;

export const activityItemSchema = z
  .object({
    seq: seqSchema,
    opId: uuidSchema,
    actorId: uuidSchema,
    actorDisplayName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH),
    actorMarkerIndex: z
      .number()
      .int()
      .min(MIN_MARKER_INDEX)
      .max(MAX_MARKER_INDEX)
      .nullable(),
    type: z.string().min(1),
    op: committedOpSchema,
    createdAt: z.string().datetime()
  })
  .strict();

export type ActivityItem = z.infer<typeof activityItemSchema>;

export const activityResponseSchema = z
  .object({
    items: z.array(activityItemSchema),
    nextBeforeSeq: seqSchema.nullable()
  })
  .strict();

export type ActivityResponse = z.infer<typeof activityResponseSchema>;
