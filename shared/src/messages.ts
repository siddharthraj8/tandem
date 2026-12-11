import { z } from 'zod';
import {
  MAX_BOARD_TITLE_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_MARKER_INDEX,
  MIN_MARKER_INDEX
} from './limits.js';
import {
  boardRoleSchema,
  cardDescriptionSchema,
  cardTitleSchema,
  clientOpSchema,
  columnTitleSchema,
  committedOpSchema,
  positionKeySchema,
  rejectCodeSchema,
  uuidSchema
} from './ops.js';

export const seqSchema = z.number().int().min(0);

export const dragPresenceSchema = z
  .object({
    cardId: uuidSchema,
    columnId: uuidSchema,
    afterCardId: uuidSchema.nullable()
  })
  .strict();

export type DragPresence = z.infer<typeof dragPresenceSchema>;

export const clientHelloMessageSchema = z
  .object({
    type: z.literal('hello'),
    boardId: uuidSchema,
    lastSeq: seqSchema
  })
  .strict();

export const clientOpMessageSchema = z
  .object({
    type: z.literal('op'),
    opId: uuidSchema,
    op: clientOpSchema
  })
  .strict();

export const clientPresenceMessageSchema = z
  .object({
    type: z.literal('presence'),
    editingCardId: uuidSchema.nullable().optional(),
    drag: dragPresenceSchema.nullable().optional()
  })
  .strict();

export const clientPingMessageSchema = z
  .object({
    type: z.literal('ping')
  })
  .strict();

export const clientMessageSchema = z.discriminatedUnion('type', [
  clientHelloMessageSchema,
  clientOpMessageSchema,
  clientPresenceMessageSchema,
  clientPingMessageSchema
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;

export const committedOpEnvelopeSchema = z
  .object({
    seq: seqSchema,
    opId: uuidSchema,
    actorId: uuidSchema,
    op: committedOpSchema,
    createdAt: z.string().datetime().optional()
  })
  .strict();

export type CommittedOpEnvelope = z.infer<typeof committedOpEnvelopeSchema>;

export const boardSummarySchema = z
  .object({
    id: uuidSchema,
    title: z.string().trim().min(1).max(MAX_BOARD_TITLE_LENGTH),
    ownerId: uuidSchema,
    seq: seqSchema,
    createdAt: z.string().datetime()
  })
  .strict();

export const boardMemberStateSchema = z
  .object({
    userId: uuidSchema,
    displayName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH),
    role: boardRoleSchema,
    markerIndex: z.number().int().min(MIN_MARKER_INDEX).max(MAX_MARKER_INDEX),
    joinedAt: z.string().datetime()
  })
  .strict();

export const columnStateSchema = z
  .object({
    id: uuidSchema,
    boardId: uuidSchema,
    title: columnTitleSchema,
    position: positionKeySchema,
    createdAt: z.string().datetime()
  })
  .strict();

export const cardStateSchema = z
  .object({
    id: uuidSchema,
    boardId: uuidSchema,
    columnId: uuidSchema,
    title: cardTitleSchema,
    description: cardDescriptionSchema,
    position: positionKeySchema,
    descVersion: z.number().int().min(0),
    createdBy: uuidSchema,
    updatedBy: uuidSchema,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime()
  })
  .strict();

export const boardStateSchema = z
  .object({
    board: boardSummarySchema,
    members: z.array(boardMemberStateSchema),
    columnsById: z.record(uuidSchema, columnStateSchema),
    columnOrder: z.array(uuidSchema),
    cardsById: z.record(uuidSchema, cardStateSchema),
    cardOrderByColumn: z.record(uuidSchema, z.array(uuidSchema))
  })
  .strict();

export type BoardMemberState = z.infer<typeof boardMemberStateSchema>;
export type ColumnState = z.infer<typeof columnStateSchema>;
export type CardState = z.infer<typeof cardStateSchema>;
export type BoardState = z.infer<typeof boardStateSchema>;

export const serverReplayMessageSchema = z
  .object({
    type: z.literal('replay'),
    ops: z.array(committedOpEnvelopeSchema),
    seq: seqSchema
  })
  .strict();

export const serverSnapshotMessageSchema = z
  .object({
    type: z.literal('snapshot'),
    state: boardStateSchema,
    seq: seqSchema
  })
  .strict();

export const serverOpMessageSchema = z
  .object({
    type: z.literal('op'),
    seq: seqSchema,
    opId: uuidSchema,
    actorId: uuidSchema,
    op: committedOpSchema,
    createdAt: z.string().datetime().optional()
  })
  .strict();

export const conflictLatestSchema = z
  .object({
    description: cardDescriptionSchema,
    descVersion: z.number().int().min(0)
  })
  .strict();

export const serverRejectMessageSchema = z
  .object({
    type: z.literal('reject'),
    opId: uuidSchema,
    code: rejectCodeSchema,
    message: z.string().min(1),
    latest: conflictLatestSchema.optional()
  })
  .strict();

export const memberPresenceSchema = z
  .object({
    userId: uuidSchema,
    online: z.boolean(),
    editingCardId: uuidSchema.nullable(),
    drag: dragPresenceSchema.nullable()
  })
  .strict();

export type MemberPresence = z.infer<typeof memberPresenceSchema>;

export const serverPresenceMessageSchema = z
  .object({
    type: z.literal('presence'),
    members: z.array(memberPresenceSchema)
  })
  .strict();

export const serverMemberUpdatedMessageSchema = z
  .object({
    type: z.literal('member'),
    userId: uuidSchema,
    role: boardRoleSchema,
    displayName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH).optional(),
    markerIndex: z.number().int().min(MIN_MARKER_INDEX).max(MAX_MARKER_INDEX).optional()
  })
  .strict();

export const serverMemberRemovedMessageSchema = z
  .object({
    type: z.literal('member'),
    userId: uuidSchema,
    removed: z.literal(true)
  })
  .strict();

export const serverMemberMessageSchema = z.union([
  serverMemberUpdatedMessageSchema,
  serverMemberRemovedMessageSchema
]);

export const protocolErrorCodeSchema = z.enum([
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'INVALID_MESSAGE',
  'MESSAGE_TOO_LARGE',
  'RATE_LIMITED',
  'HELLO_REQUIRED',
  'INTERNAL_ERROR'
]);

export type ProtocolErrorCode = z.infer<typeof protocolErrorCodeSchema>;

export const serverErrorMessageSchema = z
  .object({
    type: z.literal('error'),
    code: protocolErrorCodeSchema,
    message: z.string().min(1)
  })
  .strict();

export const serverPongMessageSchema = z
  .object({
    type: z.literal('pong')
  })
  .strict();

export const serverMessageSchema = z.union([
  serverReplayMessageSchema,
  serverSnapshotMessageSchema,
  serverOpMessageSchema,
  serverRejectMessageSchema,
  serverPresenceMessageSchema,
  serverMemberMessageSchema,
  serverErrorMessageSchema,
  serverPongMessageSchema
]);

export type ServerMessage = z.infer<typeof serverMessageSchema>;
