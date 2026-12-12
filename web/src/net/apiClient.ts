import {
  acceptInviteResponseSchema,
  activityResponseSchema,
  apiErrorBodySchema,
  authResponseSchema,
  boardListItemSchema,
  boardSnapshotResponseSchema,
  createInviteResponseSchema,
  wsTicketResponseSchema,
  type AcceptInviteResponse,
  type ActivityResponse,
  type AuthResponse,
  type BoardListItem,
  type BoardSnapshotResponse,
  type CreateInviteInput,
  type CreateInviteResponse,
  type LoginInput,
  type RegisterInput,
  type WsTicketResponse
} from '@tandem/shared';
import { z } from 'zod';
import { getApiBaseUrl } from './config';

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string;

  constructor(status: number, code: string, message: string, requestId = '') {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

async function requestJson<T>(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    schema: z.ZodType<T>;
  }
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });

  const rawText = await response.text();
  let parsedBody: unknown = null;
  if (rawText.length > 0) {
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      parsedBody = null;
    }
  }

  if (!response.ok) {
    const errorParsed = apiErrorBodySchema.safeParse(parsedBody);
    if (errorParsed.success) {
      throw new ApiRequestError(
        response.status,
        errorParsed.data.error.code,
        errorParsed.data.error.message,
        errorParsed.data.error.requestId
      );
    }
    throw new ApiRequestError(response.status, 'REQUEST_FAILED', 'Request failed');
  }

  return options.schema.parse(parsedBody);
}

const boardsListResponseSchema = z.object({
  boards: z.array(boardListItemSchema)
});

const singleBoardResponseSchema = z.object({
  board: boardListItemSchema
});

const deleteBoardResponseSchema = z.object({
  id: z.string(),
  deleted: z.boolean()
});

export function registerAccount(input: RegisterInput): Promise<AuthResponse> {
  return requestJson('/auth/register', {
    method: 'POST',
    body: input,
    schema: authResponseSchema
  });
}

export function loginAccount(input: LoginInput): Promise<AuthResponse> {
  return requestJson('/auth/login', {
    method: 'POST',
    body: input,
    schema: authResponseSchema
  });
}

export function fetchWsTicket(token: string): Promise<WsTicketResponse> {
  return requestJson('/ws-ticket', {
    method: 'POST',
    token,
    schema: wsTicketResponseSchema
  });
}

export async function fetchBoards(token: string): Promise<BoardListItem[]> {
  const data = await requestJson('/boards', {
    token,
    schema: boardsListResponseSchema
  });
  return data.boards;
}

export async function createBoard(token: string, title: string): Promise<BoardListItem> {
  const data = await requestJson('/boards', {
    method: 'POST',
    token,
    body: { title },
    schema: singleBoardResponseSchema
  });
  return data.board;
}

export async function createDemoBoard(token: string): Promise<BoardListItem> {
  const data = await requestJson('/demo', {
    method: 'POST',
    token,
    schema: singleBoardResponseSchema
  });
  return data.board;
}

export async function startGuestDemoSession(): Promise<{
  session: AuthResponse;
  board: BoardListItem;
}> {
  const id = crypto.randomUUID();
  const session = await registerAccount({
    displayName: 'Sid',
    email: `demo-${id}@tandem.demo`,
    password: `${id}${crypto.randomUUID()}`
  });
  const board = await createDemoBoard(session.token);
  return { session, board };
}

export async function renameBoard(
  token: string,
  boardId: string,
  title: string
): Promise<BoardListItem> {
  const data = await requestJson(`/boards/${boardId}`, {
    method: 'PATCH',
    token,
    body: { title },
    schema: singleBoardResponseSchema
  });
  return data.board;
}

export async function deleteBoard(token: string, boardId: string): Promise<void> {
  await requestJson(`/boards/${boardId}`, {
    method: 'DELETE',
    token,
    schema: deleteBoardResponseSchema
  });
}

export function fetchBoardSnapshot(
  token: string,
  boardId: string
): Promise<BoardSnapshotResponse> {
  return requestJson(`/boards/${boardId}`, {
    token,
    schema: boardSnapshotResponseSchema
  });
}

export function fetchBoardActivity(
  token: string,
  boardId: string,
  options: { beforeSeq?: number; limit?: number } = {}
): Promise<ActivityResponse> {
  const params = new URLSearchParams();
  if (options.limit !== undefined) {
    params.set('limit', String(options.limit));
  }
  if (options.beforeSeq !== undefined) {
    params.set('beforeSeq', String(options.beforeSeq));
  }
  const suffix = params.toString();
  const path = suffix ? `/boards/${boardId}/activity?${suffix}` : `/boards/${boardId}/activity`;
  return requestJson(path, {
    token,
    schema: activityResponseSchema
  });
}

export function createBoardInvite(
  token: string,
  boardId: string,
  input: Partial<CreateInviteInput> = {}
): Promise<CreateInviteResponse> {
  return requestJson(`/boards/${boardId}/invites`, {
    method: 'POST',
    token,
    body: input,
    schema: createInviteResponseSchema
  });
}

export function acceptBoardInvite(
  token: string,
  inviteToken: string
): Promise<AcceptInviteResponse> {
  return requestJson(`/invites/${encodeURIComponent(inviteToken)}/accept`, {
    method: 'POST',
    token,
    schema: acceptInviteResponseSchema
  });
}
