import { z } from 'zod';
import {
  MAX_CARD_DESCRIPTION_LENGTH,
  MAX_CARD_TITLE_LENGTH,
  MAX_COLUMN_TITLE_LENGTH
} from './limits.js';

export const uuidSchema = z.string().uuid();

export const boardRoleSchema = z.enum(['owner', 'editor', 'viewer']);
export type BoardRole = z.infer<typeof boardRoleSchema>;

export const inviteRoleSchema = z.enum(['editor', 'viewer']);
export type InviteRole = z.infer<typeof inviteRoleSchema>;

export const columnTitleSchema = z.string().trim().min(1).max(MAX_COLUMN_TITLE_LENGTH);
export const cardTitleSchema = z.string().trim().min(1).max(MAX_CARD_TITLE_LENGTH);
export const cardDescriptionSchema = z.string().max(MAX_CARD_DESCRIPTION_LENGTH);
export const positionKeySchema = z.string().min(1).max(512);

export const rebalancedPositionSchema = z
  .object({
    id: uuidSchema,
    position: positionKeySchema
  })
  .strict();

export const columnCreateClientOpSchema = z
  .object({
    type: z.literal('column.create'),
    columnId: uuidSchema,
    title: columnTitleSchema,
    afterColumnId: uuidSchema.nullable().optional()
  })
  .strict();

export const columnRenameClientOpSchema = z
  .object({
    type: z.literal('column.rename'),
    columnId: uuidSchema,
    title: columnTitleSchema
  })
  .strict();

export const columnMoveClientOpSchema = z
  .object({
    type: z.literal('column.move'),
    columnId: uuidSchema,
    afterColumnId: uuidSchema.nullable(),
    title: columnTitleSchema.optional()
  })
  .strict();

export const columnDeleteClientOpSchema = z
  .object({
    type: z.literal('column.delete'),
    columnId: uuidSchema,
    title: columnTitleSchema.optional()
  })
  .strict();

export const cardCreateClientOpSchema = z
  .object({
    type: z.literal('card.create'),
    cardId: uuidSchema,
    columnId: uuidSchema,
    title: cardTitleSchema,
    description: cardDescriptionSchema.default(''),
    afterCardId: uuidSchema.nullable().optional()
  })
  .strict();

export const cardUpdateClientOpSchema = z
  .object({
    type: z.literal('card.update'),
    cardId: uuidSchema,
    title: cardTitleSchema.optional(),
    description: cardDescriptionSchema.optional(),
    baseDescVersion: z.number().int().min(0).optional(),
    titleSnapshot: cardTitleSchema.optional()
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.title === undefined && value.description === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'card.update must include title or description'
      });
    }
    if (value.description !== undefined && value.baseDescVersion === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['baseDescVersion'],
        message: 'baseDescVersion is required when updating description'
      });
    }
  });

export const cardMoveClientOpSchema = z
  .object({
    type: z.literal('card.move'),
    cardId: uuidSchema,
    toColumnId: uuidSchema,
    afterCardId: uuidSchema.nullable(),
    title: cardTitleSchema.optional()
  })
  .strict();

export const cardDeleteClientOpSchema = z
  .object({
    type: z.literal('card.delete'),
    cardId: uuidSchema,
    title: cardTitleSchema.optional()
  })
  .strict();

export const clientOpSchema = z.union([
  columnCreateClientOpSchema,
  columnRenameClientOpSchema,
  columnMoveClientOpSchema,
  columnDeleteClientOpSchema,
  cardCreateClientOpSchema,
  cardUpdateClientOpSchema,
  cardMoveClientOpSchema,
  cardDeleteClientOpSchema
]);

export type ClientOp = z.infer<typeof clientOpSchema>;
export type ClientOpType = ClientOp['type'];

export const columnCreateCommittedOpSchema = z
  .object({
    type: z.literal('column.create'),
    columnId: uuidSchema,
    title: columnTitleSchema,
    position: positionKeySchema,
    rebalanced: z.array(rebalancedPositionSchema).optional()
  })
  .strict();

export const columnRenameCommittedOpSchema = z
  .object({
    type: z.literal('column.rename'),
    columnId: uuidSchema,
    title: columnTitleSchema,
    previousTitle: columnTitleSchema
  })
  .strict();

export const columnMoveCommittedOpSchema = z
  .object({
    type: z.literal('column.move'),
    columnId: uuidSchema,
    title: columnTitleSchema,
    afterColumnId: uuidSchema.nullable(),
    position: positionKeySchema,
    rebalanced: z.array(rebalancedPositionSchema).optional()
  })
  .strict();

export const columnDeleteCommittedOpSchema = z
  .object({
    type: z.literal('column.delete'),
    columnId: uuidSchema,
    title: columnTitleSchema
  })
  .strict();

export const cardCreateCommittedOpSchema = z
  .object({
    type: z.literal('card.create'),
    cardId: uuidSchema,
    columnId: uuidSchema,
    columnTitle: columnTitleSchema,
    title: cardTitleSchema,
    description: cardDescriptionSchema,
    position: positionKeySchema,
    descVersion: z.number().int().min(0),
    rebalanced: z.array(rebalancedPositionSchema).optional()
  })
  .strict();

export const cardUpdateCommittedOpSchema = z
  .object({
    type: z.literal('card.update'),
    cardId: uuidSchema,
    columnId: uuidSchema,
    titleSnapshot: cardTitleSchema,
    title: cardTitleSchema.optional(),
    description: cardDescriptionSchema.optional(),
    descVersion: z.number().int().min(0)
  })
  .strict();

export const cardMoveCommittedOpSchema = z
  .object({
    type: z.literal('card.move'),
    cardId: uuidSchema,
    title: cardTitleSchema,
    fromColumnId: uuidSchema,
    fromColumnTitle: columnTitleSchema,
    toColumnId: uuidSchema,
    toColumnTitle: columnTitleSchema,
    afterCardId: uuidSchema.nullable(),
    position: positionKeySchema,
    rebalanced: z.array(rebalancedPositionSchema).optional()
  })
  .strict();

export const cardDeleteCommittedOpSchema = z
  .object({
    type: z.literal('card.delete'),
    cardId: uuidSchema,
    columnId: uuidSchema,
    columnTitle: columnTitleSchema,
    title: cardTitleSchema
  })
  .strict();

export const committedOpSchema = z.discriminatedUnion('type', [
  columnCreateCommittedOpSchema,
  columnRenameCommittedOpSchema,
  columnMoveCommittedOpSchema,
  columnDeleteCommittedOpSchema,
  cardCreateCommittedOpSchema,
  cardUpdateCommittedOpSchema,
  cardMoveCommittedOpSchema,
  cardDeleteCommittedOpSchema
]);

export type CommittedOp = z.infer<typeof committedOpSchema>;

export const rejectCodeSchema = z.enum([
  'FORBIDDEN',
  'NOT_FOUND',
  'COLUMN_NOT_EMPTY',
  'CONFLICT',
  'LIMIT_EXCEEDED',
  'INVALID'
]);

export type RejectCode = z.infer<typeof rejectCodeSchema>;
