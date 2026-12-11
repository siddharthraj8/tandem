import {
  acceptInviteResponseSchema,
  apiErrorBodySchema,
  authResponseSchema,
  boardListItemSchema,
  boardMemberDetailsSchema,
  createInviteResponseSchema
} from '@tandem/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDbClient, type DbClient } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { createLogger } from '../src/lib/logger.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://tandem:tandem@localhost:5433/tandem_test';
const TEST_JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-chars';

describe('boards, membership, roles, and invites', () => {
  let sql: DbClient;

  beforeAll(async () => {
    sql = createDbClient(TEST_DB_URL);
    await runMigrations(sql);
  });

  beforeEach(async () => {
    await sql`TRUNCATE TABLE ops, cards, columns, invites, board_members, boards, users CASCADE`;
  });

  afterAll(async () => {
    await sql`TRUNCATE TABLE ops, cards, columns, invites, board_members, boards, users CASCADE`;
    await sql.end();
  });

  async function registerUser(
    app: ReturnType<typeof createApp>,
    email: string,
    displayName: string
  ) {
    const res = await request(app).post('/auth/register').send({
      email,
      password: 'correct-horse-battery-99',
      displayName
    });
    expect(res.status).toBe(201);
    return authResponseSchema.parse(res.body);
  }

  it('enforces authentication, board CRUD, roles, and non-member 404 isolation', async () => {
    const app = createApp({
      sql,
      logger: createLogger({ level: 'error' }),
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET
    });

    const unauthRes = await request(app).get('/boards');
    expect(unauthRes.status).toBe(401);

    const owner = await registerUser(app, 'owner@tandem.dev', 'Sid');
    const editor = await registerUser(app, 'editor@tandem.dev', 'Maya');
    const viewer = await registerUser(app, 'viewer@tandem.dev', 'Noah');
    const outsider = await registerUser(app, 'outsider@tandem.dev', 'Zoe');

    const createRes = await request(app)
      .post('/boards')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Sprint board' });
    expect(createRes.status).toBe(201);
    const board = boardListItemSchema.parse(createRes.body.board);
    expect(board.role).toBe('owner');
    expect(board.markerIndex).toBe(0);

    const outsiderMembersRes = await request(app)
      .get(`/boards/${board.id}/members`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outsiderMembersRes.status).toBe(404);

    const outsiderPatchRes = await request(app)
      .patch(`/boards/${board.id}`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ title: 'Hacked' });
    expect(outsiderPatchRes.status).toBe(404);

    const editorInviteRes = await request(app)
      .post(`/boards/${board.id}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'editor', maxUses: 5 });
    expect(editorInviteRes.status).toBe(201);
    const editorInvite = createInviteResponseSchema.parse(editorInviteRes.body);

    const viewerInviteRes = await request(app)
      .post(`/boards/${board.id}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'viewer', maxUses: 5 });
    expect(viewerInviteRes.status).toBe(201);
    const viewerInvite = createInviteResponseSchema.parse(viewerInviteRes.body);

    const joinEditor = await request(app)
      .post(`/invites/${editorInvite.token}/accept`)
      .set('Authorization', `Bearer ${editor.token}`);
    expect(joinEditor.status).toBe(200);
    expect(acceptInviteResponseSchema.parse(joinEditor.body).markerIndex).toBe(1);

    const joinViewer = await request(app)
      .post(`/invites/${viewerInvite.token}/accept`)
      .set('Authorization', `Bearer ${viewer.token}`);
    expect(joinViewer.status).toBe(200);
    expect(acceptInviteResponseSchema.parse(joinViewer.body).markerIndex).toBe(2);

    const editorRenameRes = await request(app)
      .patch(`/boards/${board.id}`)
      .set('Authorization', `Bearer ${editor.token}`)
      .send({ title: 'Denied' });
    expect(editorRenameRes.status).toBe(403);

    const viewerCreateInviteRes = await request(app)
      .post(`/boards/${board.id}/invites`)
      .set('Authorization', `Bearer ${viewer.token}`)
      .send({ role: 'editor' });
    expect(viewerCreateInviteRes.status).toBe(403);

    const editorRoleChangeRes = await request(app)
      .patch(`/boards/${board.id}/members/${viewer.user.id}`)
      .set('Authorization', `Bearer ${editor.token}`)
      .send({ role: 'editor' });
    expect(editorRoleChangeRes.status).toBe(403);

    const ownerRenameRes = await request(app)
      .patch(`/boards/${board.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Q4 Sprint' });
    expect(ownerRenameRes.status).toBe(200);
    expect(ownerRenameRes.body.board.title).toBe('Q4 Sprint');

    const membersRes = await request(app)
      .get(`/boards/${board.id}/members`)
      .set('Authorization', `Bearer ${viewer.token}`);
    expect(membersRes.status).toBe(200);
    const members = membersRes.body.members.map((m: unknown) =>
      boardMemberDetailsSchema.parse(m)
    );
    expect(members.map((m: { displayName: string; role: string }) => [m.displayName, m.role])).toEqual(
      [
        ['Sid', 'owner'],
        ['Maya', 'editor'],
        ['Noah', 'viewer']
      ]
    );

    const demoteOwnerRes = await request(app)
      .patch(`/boards/${board.id}/members/${owner.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'viewer' });
    expect(demoteOwnerRes.status).toBe(422);

    const promoteViewerRes = await request(app)
      .patch(`/boards/${board.id}/members/${viewer.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'editor' });
    expect(promoteViewerRes.status).toBe(200);
    expect(promoteViewerRes.body.member.role).toBe('editor');

    const removeOwnerRes = await request(app)
      .delete(`/boards/${board.id}/members/${owner.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(removeOwnerRes.status).toBe(422);

    const removeEditorRes = await request(app)
      .delete(`/boards/${board.id}/members/${editor.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(removeEditorRes.status).toBe(200);

    const removedEditorReadRes = await request(app)
      .get(`/boards/${board.id}/members`)
      .set('Authorization', `Bearer ${editor.token}`);
    expect(removedEditorReadRes.status).toBe(404);

    const editorBoardsRes = await request(app)
      .get('/boards')
      .set('Authorization', `Bearer ${editor.token}`);
    expect(editorBoardsRes.body.boards).toEqual([]);

    const editorDeleteBoardRes = await request(app)
      .delete(`/boards/${board.id}`)
      .set('Authorization', `Bearer ${viewer.token}`);
    expect(editorDeleteBoardRes.status).toBe(403);

    const ownerDeleteBoardRes = await request(app)
      .delete(`/boards/${board.id}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(ownerDeleteBoardRes.status).toBe(200);

    const listAfterDeleteRes = await request(app)
      .get('/boards')
      .set('Authorization', `Bearer ${owner.token}`);
    expect(listAfterDeleteRes.body.boards).toEqual([]);

    const deletedMembersRes = await request(app)
      .get(`/boards/${board.id}/members`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(deletedMembersRes.status).toBe(404);
  });

  it('stores invite tokens hashed, keeps secrets out of logs, reuses lowest marker_index, and rejects revoked/expired/used invites', async () => {
    let nowMs = 1_700_000_000_000;
    const logs: string[] = [];
    const app = createApp({
      sql,
      logger: createLogger({ level: 'debug', write: (line) => logs.push(line) }),
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET,
      inviteNow: () => nowMs
    });

    const owner = await registerUser(app, 'owner@tandem.dev', 'Sid');
    const u1 = await registerUser(app, 'u1@tandem.dev', 'User1');
    const u2 = await registerUser(app, 'u2@tandem.dev', 'User2');
    const u3 = await registerUser(app, 'u3@tandem.dev', 'User3');

    const boardRes = await request(app)
      .post('/boards')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Invite tests' });
    const boardId = boardRes.body.board.id as string;

    const inv1Res = await request(app)
      .post(`/boards/${boardId}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'editor', maxUses: 3, expiresInHours: 2 });
    const inv1 = createInviteResponseSchema.parse(inv1Res.body);

    const inviteDbRows = await sql<{ token_hash: string }[]>`
      SELECT token_hash FROM invites WHERE id = ${inv1.invite.id}
    `;
    expect(inviteDbRows[0]?.token_hash).not.toBe(inv1.token);
    expect(inviteDbRows[0]?.token_hash).toMatch(/^[0-9a-f]{64}$/);

    const a1 = await request(app)
      .post(`/invites/${inv1.token}/accept`)
      .set('Authorization', `Bearer ${u1.token}`);
    expect(a1.status).toBe(200);
    expect(a1.body.markerIndex).toBe(1);

    const dupJoin = await request(app)
      .post(`/invites/${inv1.token}/accept`)
      .set('Authorization', `Bearer ${u1.token}`);
    expect(dupJoin.status).toBe(409);

    const a2 = await request(app)
      .post(`/invites/${inv1.token}/accept`)
      .set('Authorization', `Bearer ${u2.token}`);
    expect(a2.status).toBe(200);
    expect(a2.body.markerIndex).toBe(2);

    await request(app)
      .delete(`/boards/${boardId}/members/${u1.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`);

    const a3 = await request(app)
      .post(`/invites/${inv1.token}/accept`)
      .set('Authorization', `Bearer ${u3.token}`);
    expect(a3.status).toBe(200);
    expect(a3.body.markerIndex).toBe(1);

    const exhaustedRes = await request(app)
      .post(`/invites/${inv1.token}/accept`)
      .set('Authorization', `Bearer ${u1.token}`);
    expect(exhaustedRes.status).toBe(422);
    expect(apiErrorBodySchema.parse(exhaustedRes.body).error.code).toBe('INVITE_EXHAUSTED');

    const invRevokeRes = await request(app)
      .post(`/boards/${boardId}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'viewer' });
    const invRevoke = createInviteResponseSchema.parse(invRevokeRes.body);

    const revokeRes = await request(app)
      .delete(`/boards/${boardId}/invites/${invRevoke.invite.id}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(revokeRes.status).toBe(200);

    const acceptRevokedRes = await request(app)
      .post(`/invites/${invRevoke.token}/accept`)
      .set('Authorization', `Bearer ${u1.token}`);
    expect(acceptRevokedRes.status).toBe(422);
    expect(apiErrorBodySchema.parse(acceptRevokedRes.body).error.code).toBe('INVITE_REVOKED');

    const invExpireRes = await request(app)
      .post(`/boards/${boardId}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'editor', expiresInHours: 1 });
    const invExpire = createInviteResponseSchema.parse(invExpireRes.body);

    nowMs += 3_600_000;

    const acceptExpiredRes = await request(app)
      .post(`/invites/${invExpire.token}/accept`)
      .set('Authorization', `Bearer ${u1.token}`);
    expect(acceptExpiredRes.status).toBe(422);
    expect(apiErrorBodySchema.parse(acceptExpiredRes.body).error.code).toBe('INVITE_EXPIRED');

    const joinedLogs = logs.join('\n');
    expect(joinedLogs).not.toContain(inv1.token);
    expect(joinedLogs).not.toContain(invRevoke.token);
    expect(joinedLogs).not.toContain(invExpire.token);
  });

  it('never exceeds max_uses under parallel invite accepts', async () => {
    const app = createApp({
      sql,
      logger: createLogger({ level: 'error' }),
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET
    });

    const owner = await registerUser(app, 'owner@tandem.dev', 'Sid');
    const candidates = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        registerUser(app, `c${i}@tandem.dev`, `Candidate ${i}`)
      )
    );

    const boardRes = await request(app)
      .post('/boards')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Concurrent uses' });
    const boardId = boardRes.body.board.id as string;

    const inviteRes = await request(app)
      .post(`/boards/${boardId}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'editor', maxUses: 3 });
    const invite = createInviteResponseSchema.parse(inviteRes.body);

    const results = await Promise.all(
      candidates.map((user) =>
        request(app)
          .post(`/invites/${invite.token}/accept`)
          .set('Authorization', `Bearer ${user.token}`)
      )
    );

    const successes = results.filter((res) => res.status === 200);
    const failures = results.filter((res) => res.status === 422);
    expect(successes).toHaveLength(3);
    expect(failures).toHaveLength(2);

    const inviteRows = await sql<{ uses: number }[]>`
      SELECT uses FROM invites WHERE id = ${invite.invite.id}
    `;
    expect(inviteRows[0]?.uses).toBe(3);

    const memberRows = await sql<{ marker_index: number }[]>`
      SELECT marker_index FROM board_members WHERE board_id = ${boardId} ORDER BY marker_index ASC
    `;
    expect(memberRows.map((r) => r.marker_index)).toEqual([0, 1, 2, 3]);
  });

  it('enforces the 6-member board limit with 422 under parallel invite accepts', async () => {
    const app = createApp({
      sql,
      logger: createLogger({ level: 'error' }),
      corsOrigin: 'http://localhost:5173',
      jwtSecret: TEST_JWT_SECRET
    });

    const owner = await registerUser(app, 'owner@tandem.dev', 'Sid');
    const users = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        registerUser(app, `m${i}@tandem.dev`, `Member ${i}`)
      )
    );

    const boardRes = await request(app)
      .post('/boards')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Six max' });
    const boardId = boardRes.body.board.id as string;

    const inviteRes = await request(app)
      .post(`/boards/${boardId}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'editor', maxUses: 10 });
    const invite = createInviteResponseSchema.parse(inviteRes.body);

    const results = await Promise.all(
      users.map((user) =>
        request(app)
          .post(`/invites/${invite.token}/accept`)
          .set('Authorization', `Bearer ${user.token}`)
      )
    );

    const successes = results.filter((res) => res.status === 200);
    const failures = results.filter((res) => res.status === 422);
    expect(successes).toHaveLength(5);
    expect(failures).toHaveLength(3);
    for (const failure of failures) {
      expect(apiErrorBodySchema.parse(failure.body).error.code).toBe('BOARD_FULL');
    }

    const memberRows = await sql<{ marker_index: number }[]>`
      SELECT marker_index FROM board_members WHERE board_id = ${boardId} ORDER BY marker_index ASC
    `;
    expect(memberRows.map((r) => r.marker_index)).toEqual([0, 1, 2, 3, 4, 5]);

    const inviteRows = await sql<{ uses: number }[]>`
      SELECT uses FROM invites WHERE id = ${invite.invite.id}
    `;
    expect(inviteRows[0]?.uses).toBe(5);
  });
});
