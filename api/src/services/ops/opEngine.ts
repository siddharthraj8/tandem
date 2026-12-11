import {
  clientOpSchema,
  committedOpSchema,
  computeInsertPosition,
  MAX_CARDS_PER_BOARD,
  MAX_CARDS_PER_COLUMN,
  MAX_COLUMNS_PER_BOARD,
  uuidSchema,
  type BoardRole,
  type ClientOp,
  type CommittedOp,
  type RebalancedPosition,
  type RejectCode
} from '@tandem/shared';
import type postgres from 'postgres';
import type { DbClient } from '../../db/client.js';

export interface ApplyClientOpInput {
  boardId: string;
  actorId: string;
  opId: string;
  op: unknown;
}

export interface ConflictLatest {
  description: string;
  descVersion: number;
}

export interface AppliedOpResult {
  kind: 'applied';
  duplicate: boolean;
  seq: number;
  opId: string;
  actorId: string;
  op: CommittedOp;
  createdAt: string;
}

export interface RejectedOpResult {
  kind: 'rejected';
  opId: string;
  code: RejectCode;
  message: string;
  latest?: ConflictLatest;
}

export type ApplyOpResult = AppliedOpResult | RejectedOpResult;

class OpRejectionError extends Error {
  readonly code: RejectCode;
  readonly latest?: ConflictLatest;

  constructor(code: RejectCode, message: string, latest?: ConflictLatest) {
    super(message);
    this.name = 'OpRejectionError';
    this.code = code;
    this.latest = latest;
  }
}

interface StoredOpRow {
  seq: string | number;
  op_id: string;
  actor_id: string;
  type: string;
  payload: unknown;
  created_at: Date;
}

interface OrderedEntityRow {
  id: string;
  position: string;
}

function parseCommittedOp(type: string, payload: unknown): CommittedOp {
  const rawPayload =
    typeof payload === 'string'
      ? (JSON.parse(payload) as Record<string, unknown>)
      : (payload as Record<string, unknown>);
  return committedOpSchema.parse({
    ...rawPayload,
    type
  });
}

async function findExistingOp(
  txSql: postgres.Sql,
  boardId: string,
  opId: string
): Promise<AppliedOpResult | null> {
  const rows = await txSql<StoredOpRow[]>`
    SELECT seq, op_id, actor_id, type, payload, created_at
    FROM ops
    WHERE board_id = ${boardId} AND op_id = ${opId}
  `;
  const row = rows[0];
  if (!row) {
    return null;
  }
  return {
    kind: 'applied',
    duplicate: true,
    seq: Number(row.seq),
    opId: row.op_id,
    actorId: row.actor_id,
    op: parseCommittedOp(row.type, row.payload),
    createdAt: row.created_at.toISOString()
  };
}

async function applyRebalancedColumns(
  txSql: postgres.Sql,
  boardId: string,
  rebalanced: readonly RebalancedPosition[],
  excludeId?: string
): Promise<void> {
  for (const item of rebalanced) {
    if (item.id === excludeId) {
      continue;
    }
    await txSql`
      UPDATE columns
      SET position = ${item.position}
      WHERE id = ${item.id} AND board_id = ${boardId} AND deleted_at IS NULL
    `;
  }
}

async function applyRebalancedCards(
  txSql: postgres.Sql,
  boardId: string,
  rebalanced: readonly RebalancedPosition[],
  excludeId?: string
): Promise<void> {
  for (const item of rebalanced) {
    if (item.id === excludeId) {
      continue;
    }
    await txSql`
      UPDATE cards
      SET position = ${item.position}
      WHERE id = ${item.id} AND board_id = ${boardId} AND deleted_at IS NULL
    `;
  }
}

async function handleColumnCreate(
  txSql: postgres.Sql,
  boardId: string,
  op: Extract<ClientOp, { type: 'column.create' }>,
  opTime: Date
): Promise<CommittedOp> {
  const activeColumns = await txSql<OrderedEntityRow[]>`
    SELECT id, position
    FROM columns
    WHERE board_id = ${boardId} AND deleted_at IS NULL
    ORDER BY position, id
  `;
  if (activeColumns.length >= MAX_COLUMNS_PER_BOARD) {
    throw new OpRejectionError(
      'LIMIT_EXCEEDED',
      `Boards can have at most ${MAX_COLUMNS_PER_BOARD} columns.`
    );
  }

  const existingIdRows = await txSql<{ id: string }[]>`
    SELECT id FROM columns WHERE id = ${op.columnId}
  `;
  if (existingIdRows.length > 0) {
    throw new OpRejectionError('INVALID', 'Column ID is already in use.');
  }

  const computed = computeInsertPosition(activeColumns, op.columnId, op.afterColumnId);
  if (computed.rebalanced) {
    await applyRebalancedColumns(txSql, boardId, computed.rebalanced, op.columnId);
  }

  await txSql`
    INSERT INTO columns (id, board_id, title, position, created_at)
    VALUES (${op.columnId}, ${boardId}, ${op.title}, ${computed.position}, ${opTime})
  `;

  return {
    type: 'column.create',
    columnId: op.columnId,
    title: op.title,
    position: computed.position,
    ...(computed.rebalanced ? { rebalanced: computed.rebalanced } : {})
  };
}

async function handleColumnRename(
  txSql: postgres.Sql,
  boardId: string,
  op: Extract<ClientOp, { type: 'column.rename' }>
): Promise<CommittedOp> {
  const rows = await txSql<{ id: string; title: string }[]>`
    SELECT id, title
    FROM columns
    WHERE id = ${op.columnId} AND board_id = ${boardId} AND deleted_at IS NULL
  `;
  const existing = rows[0];
  if (!existing) {
    throw new OpRejectionError('NOT_FOUND', 'Column not found.');
  }

  await txSql`
    UPDATE columns
    SET title = ${op.title}
    WHERE id = ${op.columnId} AND board_id = ${boardId}
  `;

  return {
    type: 'column.rename',
    columnId: op.columnId,
    title: op.title,
    previousTitle: existing.title
  };
}

async function handleColumnMove(
  txSql: postgres.Sql,
  boardId: string,
  op: Extract<ClientOp, { type: 'column.move' }>
): Promise<CommittedOp> {
  const activeColumns = await txSql<{ id: string; title: string; position: string }[]>`
    SELECT id, title, position
    FROM columns
    WHERE board_id = ${boardId} AND deleted_at IS NULL
    ORDER BY position, id
  `;
  const target = activeColumns.find((col) => col.id === op.columnId);
  if (!target) {
    throw new OpRejectionError('NOT_FOUND', 'Column not found.');
  }

  const computed = computeInsertPosition(activeColumns, op.columnId, op.afterColumnId);
  if (computed.rebalanced) {
    await applyRebalancedColumns(txSql, boardId, computed.rebalanced);
  } else {
    await txSql`
      UPDATE columns
      SET position = ${computed.position}
      WHERE id = ${op.columnId} AND board_id = ${boardId}
    `;
  }

  return {
    type: 'column.move',
    columnId: op.columnId,
    title: target.title,
    afterColumnId: op.afterColumnId,
    position: computed.position,
    ...(computed.rebalanced ? { rebalanced: computed.rebalanced } : {})
  };
}

async function handleColumnDelete(
  txSql: postgres.Sql,
  boardId: string,
  op: Extract<ClientOp, { type: 'column.delete' }>,
  opTime: Date
): Promise<CommittedOp> {
  const rows = await txSql<{ id: string; title: string }[]>`
    SELECT id, title
    FROM columns
    WHERE id = ${op.columnId} AND board_id = ${boardId} AND deleted_at IS NULL
  `;
  const target = rows[0];
  if (!target) {
    throw new OpRejectionError('NOT_FOUND', 'Column not found.');
  }

  const cardRows = await txSql<{ id: string }[]>`
    SELECT id
    FROM cards
    WHERE board_id = ${boardId} AND column_id = ${op.columnId} AND deleted_at IS NULL
    LIMIT 1
  `;
  if (cardRows.length > 0) {
    throw new OpRejectionError('COLUMN_NOT_EMPTY', 'Column must be empty before deleting.');
  }

  await txSql`
    UPDATE columns
    SET deleted_at = ${opTime}
    WHERE id = ${op.columnId} AND board_id = ${boardId}
  `;

  return {
    type: 'column.delete',
    columnId: op.columnId,
    title: target.title
  };
}

async function handleCardCreate(
  txSql: postgres.Sql,
  boardId: string,
  actorId: string,
  op: Extract<ClientOp, { type: 'card.create' }>,
  opTime: Date
): Promise<CommittedOp> {
  const colRows = await txSql<{ id: string; title: string }[]>`
    SELECT id, title
    FROM columns
    WHERE id = ${op.columnId} AND board_id = ${boardId} AND deleted_at IS NULL
  `;
  const column = colRows[0];
  if (!column) {
    throw new OpRejectionError('NOT_FOUND', 'Target column not found.');
  }

  const totalRows = await txSql<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM cards
    WHERE board_id = ${boardId} AND deleted_at IS NULL
  `;
  if ((totalRows[0]?.count ?? 0) >= MAX_CARDS_PER_BOARD) {
    throw new OpRejectionError(
      'LIMIT_EXCEEDED',
      `Boards can have at most ${MAX_CARDS_PER_BOARD} cards.`
    );
  }

  const colCards = await txSql<OrderedEntityRow[]>`
    SELECT id, position
    FROM cards
    WHERE board_id = ${boardId} AND column_id = ${op.columnId} AND deleted_at IS NULL
    ORDER BY position, id
  `;
  if (colCards.length >= MAX_CARDS_PER_COLUMN) {
    throw new OpRejectionError(
      'LIMIT_EXCEEDED',
      `Columns can have at most ${MAX_CARDS_PER_COLUMN} cards.`
    );
  }

  const existingIdRows = await txSql<{ id: string }[]>`
    SELECT id FROM cards WHERE id = ${op.cardId}
  `;
  if (existingIdRows.length > 0) {
    throw new OpRejectionError('INVALID', 'Card ID is already in use.');
  }

  const computed = computeInsertPosition(colCards, op.cardId, op.afterCardId);
  if (computed.rebalanced) {
    await applyRebalancedCards(txSql, boardId, computed.rebalanced, op.cardId);
  }

  await txSql`
    INSERT INTO cards (
      id,
      board_id,
      column_id,
      title,
      description,
      position,
      desc_version,
      created_by,
      created_at,
      updated_at
    )
    VALUES (
      ${op.cardId},
      ${boardId},
      ${op.columnId},
      ${op.title},
      ${op.description},
      ${computed.position},
      0,
      ${actorId},
      ${opTime},
      ${opTime}
    )
  `;

  return {
    type: 'card.create',
    cardId: op.cardId,
    columnId: op.columnId,
    columnTitle: column.title,
    title: op.title,
    description: op.description,
    position: computed.position,
    descVersion: 0,
    ...(computed.rebalanced ? { rebalanced: computed.rebalanced } : {})
  };
}

async function handleCardUpdate(
  txSql: postgres.Sql,
  boardId: string,
  op: Extract<ClientOp, { type: 'card.update' }>,
  opTime: Date
): Promise<CommittedOp> {
  const rows = await txSql<
    {
      id: string;
      column_id: string;
      title: string;
      description: string;
      desc_version: number;
    }[]
  >`
    SELECT c.id, c.column_id, c.title, c.description, c.desc_version
    FROM cards c
    JOIN columns col ON col.id = c.column_id
    WHERE c.id = ${op.cardId}
      AND c.board_id = ${boardId}
      AND c.deleted_at IS NULL
      AND col.deleted_at IS NULL
  `;
  const card = rows[0];
  if (!card) {
    throw new OpRejectionError('NOT_FOUND', 'Card not found.');
  }

  if (op.description !== undefined && op.baseDescVersion !== card.desc_version) {
    const actorRows = await txSql<{ display_name: string }[]>`
      SELECT u.display_name
      FROM ops o
      JOIN users u ON u.id = o.actor_id
      WHERE o.board_id = ${boardId}
        AND o.type = 'card.update'
        AND o.payload->>'cardId' = ${op.cardId}
        AND o.payload ? 'description'
      ORDER BY o.seq DESC
      LIMIT 1
    `;
    const editorName = actorRows[0]?.display_name ?? 'A teammate';
    throw new OpRejectionError(
      'CONFLICT',
      `${editorName} changed this description while you were editing. Keep yours or use theirs.`,
      {
        description: card.description,
        descVersion: card.desc_version
      }
    );
  }

  const nextTitle = op.title ?? card.title;
  const nextDescription = op.description ?? card.description;
  const nextDescVersion =
    op.description !== undefined ? card.desc_version + 1 : card.desc_version;

  await txSql`
    UPDATE cards
    SET
      title = ${nextTitle},
      description = ${nextDescription},
      desc_version = ${nextDescVersion},
      updated_at = ${opTime}
    WHERE id = ${op.cardId} AND board_id = ${boardId}
  `;

  return {
    type: 'card.update',
    cardId: op.cardId,
    columnId: card.column_id,
    titleSnapshot: nextTitle,
    ...(op.title !== undefined ? { title: op.title } : {}),
    ...(op.description !== undefined ? { description: op.description } : {}),
    descVersion: nextDescVersion
  };
}

async function handleCardMove(
  txSql: postgres.Sql,
  boardId: string,
  op: Extract<ClientOp, { type: 'card.move' }>,
  opTime: Date
): Promise<CommittedOp> {
  const cardRows = await txSql<
    {
      id: string;
      column_id: string;
      title: string;
      from_column_title: string;
    }[]
  >`
    SELECT c.id, c.column_id, c.title, col.title AS from_column_title
    FROM cards c
    JOIN columns col ON col.id = c.column_id
    WHERE c.id = ${op.cardId}
      AND c.board_id = ${boardId}
      AND c.deleted_at IS NULL
      AND col.deleted_at IS NULL
  `;
  const card = cardRows[0];
  if (!card) {
    const deletedRows = await txSql<{ title: string; display_name: string | null }[]>`
      SELECT c.title, u.display_name
      FROM cards c
      LEFT JOIN ops o
        ON o.board_id = c.board_id
        AND o.type = 'card.delete'
        AND o.payload->>'cardId' = c.id::text
      LEFT JOIN users u ON u.id = o.actor_id
      WHERE c.id = ${op.cardId} AND c.board_id = ${boardId} AND c.deleted_at IS NOT NULL
      ORDER BY o.seq DESC
      LIMIT 1
    `;
    const deletedCard = deletedRows[0];
    if (deletedCard?.display_name) {
      throw new OpRejectionError(
        'NOT_FOUND',
        `Couldn't move '${deletedCard.title}'. ${deletedCard.display_name} deleted it.`
      );
    }
    throw new OpRejectionError('NOT_FOUND', 'Card not found.');
  }

  const targetColRows = await txSql<{ id: string; title: string }[]>`
    SELECT id, title
    FROM columns
    WHERE id = ${op.toColumnId} AND board_id = ${boardId} AND deleted_at IS NULL
  `;
  const targetCol = targetColRows[0];
  if (!targetCol) {
    throw new OpRejectionError('NOT_FOUND', 'Target column not found.');
  }

  const targetCards = await txSql<OrderedEntityRow[]>`
    SELECT id, position
    FROM cards
    WHERE board_id = ${boardId} AND column_id = ${op.toColumnId} AND deleted_at IS NULL
    ORDER BY position, id
  `;

  if (card.column_id !== op.toColumnId && targetCards.length >= MAX_CARDS_PER_COLUMN) {
    throw new OpRejectionError(
      'LIMIT_EXCEEDED',
      `Columns can have at most ${MAX_CARDS_PER_COLUMN} cards.`
    );
  }

  const computed = computeInsertPosition(targetCards, op.cardId, op.afterCardId);

  await txSql`
    UPDATE cards
    SET column_id = ${op.toColumnId}, position = ${computed.position}, updated_at = ${opTime}
    WHERE id = ${op.cardId} AND board_id = ${boardId}
  `;

  if (computed.rebalanced) {
    await applyRebalancedCards(txSql, boardId, computed.rebalanced, op.cardId);
  }

  return {
    type: 'card.move',
    cardId: op.cardId,
    title: card.title,
    fromColumnId: card.column_id,
    fromColumnTitle: card.from_column_title,
    toColumnId: op.toColumnId,
    toColumnTitle: targetCol.title,
    afterCardId: op.afterCardId,
    position: computed.position,
    ...(computed.rebalanced ? { rebalanced: computed.rebalanced } : {})
  };
}

async function handleCardDelete(
  txSql: postgres.Sql,
  boardId: string,
  op: Extract<ClientOp, { type: 'card.delete' }>,
  opTime: Date
): Promise<CommittedOp> {
  const rows = await txSql<
    { id: string; column_id: string; title: string; column_title: string }[]
  >`
    SELECT c.id, c.column_id, c.title, col.title AS column_title
    FROM cards c
    JOIN columns col ON col.id = c.column_id
    WHERE c.id = ${op.cardId}
      AND c.board_id = ${boardId}
      AND c.deleted_at IS NULL
      AND col.deleted_at IS NULL
  `;
  const card = rows[0];
  if (!card) {
    throw new OpRejectionError('NOT_FOUND', 'Card not found.');
  }

  await txSql`
    UPDATE cards
    SET deleted_at = ${opTime}, updated_at = ${opTime}
    WHERE id = ${op.cardId} AND board_id = ${boardId}
  `;

  return {
    type: 'card.delete',
    cardId: op.cardId,
    columnId: card.column_id,
    columnTitle: card.column_title,
    title: card.title
  };
}

async function executeValidatedOp(
  txSql: postgres.Sql,
  boardId: string,
  actorId: string,
  op: ClientOp,
  opTime: Date
): Promise<CommittedOp> {
  switch (op.type) {
    case 'column.create':
      return handleColumnCreate(txSql, boardId, op, opTime);
    case 'column.rename':
      return handleColumnRename(txSql, boardId, op);
    case 'column.move':
      return handleColumnMove(txSql, boardId, op);
    case 'column.delete':
      return handleColumnDelete(txSql, boardId, op, opTime);
    case 'card.create':
      return handleCardCreate(txSql, boardId, actorId, op, opTime);
    case 'card.update':
      return handleCardUpdate(txSql, boardId, op, opTime);
    case 'card.move':
      return handleCardMove(txSql, boardId, op, opTime);
    case 'card.delete':
      return handleCardDelete(txSql, boardId, op, opTime);
  }
}

export function createOpEngine(sql: DbClient) {
  return {
    async applyClientOp(input: ApplyClientOpInput): Promise<ApplyOpResult> {
      const boardIdParsed = uuidSchema.safeParse(input.boardId);
      const actorIdParsed = uuidSchema.safeParse(input.actorId);
      const opIdParsed = uuidSchema.safeParse(input.opId);
      if (!boardIdParsed.success || !actorIdParsed.success || !opIdParsed.success) {
        return {
          kind: 'rejected',
          opId: input.opId,
          code: 'INVALID',
          message: 'Invalid boardId, actorId, or opId.'
        };
      }

      const opParsed = clientOpSchema.safeParse(input.op);
      if (!opParsed.success) {
        const message = opParsed.error.issues
          .map((issue) => `${issue.path.join('.') || 'op'}: ${issue.message}`)
          .join('; ');
        return {
          kind: 'rejected',
          opId: opIdParsed.data,
          code: 'INVALID',
          message: message || 'Invalid operation payload.'
        };
      }

      const boardId = boardIdParsed.data;
      const actorId = actorIdParsed.data;
      const opId = opIdParsed.data;
      const op = opParsed.data;

      try {
        return await sql.begin(async (tx) => {
          const txSql = tx as unknown as postgres.Sql;

          const boardRows = await txSql<{ id: string; deleted_at: Date | null }[]>`
            SELECT id, deleted_at
            FROM boards
            WHERE id = ${boardId}
            FOR UPDATE
          `;
          const board = boardRows[0];
          if (!board || board.deleted_at !== null) {
            throw new OpRejectionError('NOT_FOUND', 'Board not found.');
          }

          const memberRows = await txSql<{ role: BoardRole }[]>`
            SELECT role
            FROM board_members
            WHERE board_id = ${boardId} AND user_id = ${actorId}
          `;
          const member = memberRows[0];
          if (!member) {
            throw new OpRejectionError('FORBIDDEN', 'You do not have access to this board.');
          }
          if (member.role === 'viewer') {
            throw new OpRejectionError(
              'FORBIDDEN',
              'You can view this board. Ask the owner for edit access.'
            );
          }

          const existing = await findExistingOp(txSql, boardId, opId);
          if (existing) {
            return existing;
          }

          const timeRows = await txSql<{ now: Date }[]>`SELECT now() AS now`;
          const opTime = timeRows[0]?.now ?? new Date();

          const committedOp = await executeValidatedOp(txSql, boardId, actorId, op, opTime);

          const seqRows = await txSql<{ seq: string | number }[]>`
            UPDATE boards
            SET seq = seq + 1
            WHERE id = ${boardId}
            RETURNING seq
          `;
          const nextSeq = Number(seqRows[0]!.seq);

          const { type, ...payloadBody } = committedOp;
          await txSql`
            INSERT INTO ops (board_id, seq, op_id, actor_id, type, payload, created_at)
            VALUES (
              ${boardId},
              ${nextSeq},
              ${opId},
              ${actorId},
              ${type},
              ${txSql.json(payloadBody as unknown as postgres.JSONValue)},
              ${opTime}
            )
          `;

          return {
            kind: 'applied',
            duplicate: false,
            seq: nextSeq,
            opId,
            actorId,
            op: committedOp,
            createdAt: opTime.toISOString()
          };
        });
      } catch (err) {
        if (err instanceof OpRejectionError) {
          return {
            kind: 'rejected',
            opId,
            code: err.code,
            message: err.message,
            ...(err.latest ? { latest: err.latest } : {})
          };
        }
        throw err;
      }
    }
  };
}
