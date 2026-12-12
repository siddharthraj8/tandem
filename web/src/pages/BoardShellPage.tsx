import type { AuthResponse, BoardMemberState, DragPresence, InviteRole } from '@tandem/shared';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ActivityRail } from '../components/board/ActivityRail';
import { BoardAnnouncer } from '../components/board/BoardAnnouncer';
import { BoardCanvas } from '../components/board/BoardCanvas';
import { CardDetailDrawer } from '../components/board/CardDetailDrawer';
import { Button } from '../components/Button';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { Drawer } from '../components/Drawer';
import { Input } from '../components/Input';
import { MemberMarker } from '../components/MemberMarker';
import { Popover } from '../components/Popover';
import {
  ApiRequestError,
  createBoardInvite,
  deleteBoard,
  fetchBoardActivity,
  fetchBoardSnapshot,
  renameBoard
} from '../net/apiClient';
import { TandemWsClient, type ConnectionStatus } from '../net/wsClient';
import {
  BoardStore,
  useBoardLoaded,
  useBoardMembers,
  useBoardNotice,
  useBoardTitle,
  useEphemeralMembers
} from '../state/boardStore';

export interface BoardShellPageProps {
  boardId: string;
  session: AuthResponse;
  onBackToBoards: () => void;
  onSignOut: () => void;
  onUnauthorized: () => void;
}

export function BoardShellPage({
  boardId,
  session,
  onBackToBoards,
  onSignOut,
  onUnauthorized
}: BoardShellPageProps) {
  const store = useMemo(() => new BoardStore(), [boardId]);
  const boardLoaded = useBoardLoaded(store);
  const boardTitle = useBoardTitle(store);
  const members = useBoardMembers(store);
  const ephemeralMembers = useEphemeralMembers(store);
  const boardNotice = useBoardNotice(store);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');
  const [activityOpen, setActivityOpen] = useState<boolean>(() => window.innerWidth >= 1024);
  const [loadingOlderActivity, setLoadingOlderActivity] = useState(false);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [inviteDrawerOpen, setInviteDrawerOpen] = useState(false);
  const [inviteRole, setInviteRole] = useState<InviteRole>('editor');
  const [generatedInviteUrl, setGeneratedInviteUrl] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [renameTitle, setRenameTitle] = useState('');

  const wsClientRef = useRef<TandemWsClient | null>(null);

  useEffect(() => {
    setRenameTitle(boardTitle);
  }, [boardTitle]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    setSelectedCardId(null);

    Promise.all([
      fetchBoardSnapshot(session.token, boardId),
      fetchBoardActivity(session.token, boardId, { limit: 50 })
    ])
      .then(([snapshot, activity]) => {
        if (!active) {
          return;
        }
        store.dispatch({
          type: 'INIT_SNAPSHOT',
          state: snapshot.state,
          seq: snapshot.seq,
          currentUserId: session.user.id
        });
        store.dispatch({
          type: 'SET_ACTIVITY_PAGE',
          items: activity.items,
          nextBeforeSeq: activity.nextBeforeSeq,
          append: false
        });
        setRenameTitle(snapshot.state.board.title);

        const client = new TandemWsClient({
          boardId,
          getToken: () => session.token,
          getLastSeq: () => store.getSnapshot().lastSeq,
          onStatusChange: (status) => {
            if (active) {
              setConnectionStatus(status);
            }
          },
          onRemoved: () => {
            if (active) {
              onBackToBoards();
            }
          },
          onMessage: (message) => {
            if (active) {
              store.handleServerMessage(message);
            }
          }
        });
        store.attachSender((msg) => client.send(msg));
        wsClientRef.current = client;
        client.start();
      })
      .catch((err) => {
        if (!active) {
          return;
        }
        if (err instanceof ApiRequestError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setLoadError(err instanceof Error ? err.message : 'Board not found.');
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
      store.attachSender(null);
      wsClientRef.current?.stop();
      wsClientRef.current = null;
    };
  }, [boardId, session.token, store, onBackToBoards, onUnauthorized]);

  const membersById = useMemo(() => {
    const map: Record<string, BoardMemberState> = {};
    for (const member of members) {
      map[member.userId] = member;
    }
    return map;
  }, [members]);

  const onlineUserIds = useMemo(() => {
    const next = new Set<string>();
    const entries = Object.values(ephemeralMembers);
    if (entries.length === 0) {
      if (connectionStatus === 'connected') {
        next.add(session.user.id);
      }
      return next;
    }
    for (const entry of entries) {
      if (entry.online) {
        next.add(entry.userId);
      }
    }
    return next;
  }, [connectionStatus, ephemeralMembers, session.user.id]);

  const currentMember = membersById[session.user.id];
  const isOwner = currentMember?.role === 'owner';
  const isViewer = currentMember?.role === 'viewer';
  const canEdit = currentMember !== undefined && !isViewer;

  useEffect(() => {
    if (connectionStatus !== 'connected' || !canEdit) {
      return;
    }
    wsClientRef.current?.send({
      type: 'presence',
      editingCardId: selectedCardId
    });
  }, [canEdit, connectionStatus, selectedCardId]);

  const handleDragPresenceChange = useCallback(
    (drag: DragPresence | null) => {
      if (!canEdit) {
        return;
      }
      wsClientRef.current?.send({
        type: 'presence',
        drag
      });
    },
    [canEdit]
  );

  const handleSelectCard = useCallback((cardId: string) => {
    setSelectedCardId(cardId);
  }, []);

  const handleCreateColumn = useCallback(
    (title: string) => {
      store.submitOp(session.user.id, {
        type: 'column.create',
        columnId: crypto.randomUUID(),
        title
      });
    },
    [store, session.user.id]
  );

  const handleRenameColumn = useCallback(
    (columnId: string, title: string) => {
      store.submitOp(session.user.id, {
        type: 'column.rename',
        columnId,
        title
      });
    },
    [store, session.user.id]
  );

  const handleDeleteColumn = useCallback(
    (columnId: string, title: string) => {
      store.submitOp(session.user.id, {
        type: 'column.delete',
        columnId,
        title
      });
    },
    [store, session.user.id]
  );

  const handleCreateCard = useCallback(
    (columnId: string, title: string) => {
      store.submitOp(session.user.id, {
        type: 'card.create',
        cardId: crypto.randomUUID(),
        columnId,
        title,
        description: ''
      });
    },
    [store, session.user.id]
  );

  const handleUpdateCard = useCallback(
    (input: {
      cardId: string;
      title?: string;
      description?: string;
      baseDescVersion?: number;
      titleSnapshot: string;
    }) => {
      store.submitOp(session.user.id, {
        type: 'card.update',
        cardId: input.cardId,
        titleSnapshot: input.titleSnapshot,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined
          ? { description: input.description, baseDescVersion: input.baseDescVersion ?? 0 }
          : {})
      });
    },
    [store, session.user.id]
  );

  const handleMoveCard = useCallback(
    (cardId: string, toColumnId: string, afterCardId: string | null) => {
      const card = store.getSnapshot().view?.cardsById[cardId];
      store.submitOp(session.user.id, {
        type: 'card.move',
        cardId,
        toColumnId,
        afterCardId,
        ...(card ? { title: card.title } : {})
      });
    },
    [store, session.user.id]
  );

  const handleMoveColumn = useCallback(
    (columnId: string, afterColumnId: string | null) => {
      const column = store.getSnapshot().view?.columnsById[columnId];
      store.submitOp(session.user.id, {
        type: 'column.move',
        columnId,
        afterColumnId,
        ...(column ? { title: column.title } : {})
      });
    },
    [store, session.user.id]
  );

  const handleDeleteCard = useCallback(
    (cardId: string, title: string) => {
      store.submitOp(session.user.id, {
        type: 'card.delete',
        cardId,
        title
      });
    },
    [store, session.user.id]
  );

  const handleLoadOlderActivity = useCallback(async () => {
    const beforeSeq = store.getSnapshot().activityNextBeforeSeq;
    if (beforeSeq === null || loadingOlderActivity) {
      return;
    }
    setLoadingOlderActivity(true);
    try {
      const page = await fetchBoardActivity(session.token, boardId, { beforeSeq, limit: 50 });
      store.dispatch({
        type: 'SET_ACTIVITY_PAGE',
        items: page.items,
        nextBeforeSeq: page.nextBeforeSeq,
        append: true
      });
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        onUnauthorized();
        return;
      }
      store.dispatch({
        type: 'SHOW_NOTICE',
        notice: {
          id: `activity-${Date.now()}`,
          kind: 'error',
          message: err instanceof Error ? err.message : 'Could not load older activity.'
        }
      });
    } finally {
      setLoadingOlderActivity(false);
    }
  }, [boardId, loadingOlderActivity, onUnauthorized, session.token, store]);

  async function handleCreateInvite(event: FormEvent) {
    event.preventDefault();
    try {
      const created = await createBoardInvite(session.token, boardId, { role: inviteRole });
      setGeneratedInviteUrl(`${window.location.origin}/invite/${created.token}`);
      setCopiedInvite(false);
    } catch (err) {
      store.dispatch({
        type: 'SHOW_NOTICE',
        notice: {
          id: `invite-${Date.now()}`,
          kind: 'error',
          message: err instanceof Error ? err.message : 'Could not create invite.'
        }
      });
    }
  }

  async function handleCopyInvite() {
    if (!generatedInviteUrl) {
      return;
    }
    await navigator.clipboard.writeText(generatedInviteUrl);
    setCopiedInvite(true);
  }

  async function handleRenameBoard(event: FormEvent, closePopover: () => void) {
    event.preventDefault();
    const trimmed = renameTitle.trim();
    if (!trimmed) {
      return;
    }
    try {
      const updated = await renameBoard(session.token, boardId, trimmed);
      store.dispatch({ type: 'RENAME_BOARD', title: updated.title });
      closePopover();
    } catch (err) {
      store.dispatch({
        type: 'SHOW_NOTICE',
        notice: {
          id: `rename-${Date.now()}`,
          kind: 'error',
          message: err instanceof Error ? err.message : 'Could not rename board.'
        }
      });
    }
  }

  async function handleDeleteBoard() {
    try {
      await deleteBoard(session.token, boardId);
      onBackToBoards();
    } catch (err) {
      store.dispatch({
        type: 'SHOW_NOTICE',
        notice: {
          id: `delete-board-${Date.now()}`,
          kind: 'error',
          message: err instanceof Error ? err.message : 'Could not delete board.'
        }
      });
    }
  }

  if (loading) {
    return (
      <div className="tandem-board-shell">
        <header className="tandem-topbar">
          <div className="tandem-topbar__left">
            <button
              type="button"
              className="tandem-link-btn tandem-topbar__brand"
              onClick={onBackToBoards}
            >
              Tandem
            </button>
          </div>
        </header>
        <main className="tandem-board-canvas">
          <p className="tandem-auth-subtitle">Loading board...</p>
        </main>
      </div>
    );
  }

  if (!boardLoaded) {
    return (
      <div className="tandem-board-shell">
        <header className="tandem-topbar">
          <div className="tandem-topbar__left">
            <button
              type="button"
              className="tandem-link-btn tandem-topbar__brand"
              onClick={onBackToBoards}
            >
              Tandem
            </button>
          </div>
        </header>
        <main className="tandem-board-canvas">
          <div className="tandem-alert" role="alert">
            {loadError ?? 'Board not found.'}
          </div>
          <Button variant="secondary" onClick={onBackToBoards}>
            Back to boards
          </Button>
        </main>
      </div>
    );
  }

  return (
    <div className="tandem-board-shell">
      <header className="tandem-topbar">
        <div className="tandem-topbar__left">
          <button
            type="button"
            className="tandem-link-btn tandem-topbar__brand"
            onClick={onBackToBoards}
          >
            Tandem
          </button>
          <span className="tandem-topbar__divider" aria-hidden="true" />
          <h1 className="tandem-topbar__board-title">{boardTitle}</h1>
        </div>

        <div className="tandem-topbar__right">
          <div className="tandem-marker-cluster" aria-label="Board members">
            {members.map((member) => {
              const isOnline = onlineUserIds.has(member.userId);
              const isBot = member.displayName.includes('(bot)');
              return isBot ? (
                <span key={member.userId} className="tandem-bot-chip">
                  <MemberMarker
                    markerIndex={member.markerIndex}
                    online={isOnline}
                    name={member.displayName}
                    size={16}
                  />
                  <span className="tandem-desktop-only tandem-bot-chip__label">
                    {member.displayName}
                  </span>
                </span>
              ) : (
                <MemberMarker
                  key={member.userId}
                  markerIndex={member.markerIndex}
                  online={isOnline}
                  name={member.displayName}
                  size={16}
                />
              );
            })}
          </div>

          {isOwner ? (
            <Button
              variant="secondary"
              size="sm"
              className="tandem-desktop-only"
              onClick={() => setInviteDrawerOpen(true)}
            >
              Invite people
            </Button>
          ) : null}

          <Button
            variant="ghost"
            size="sm"
            aria-pressed={activityOpen}
            onClick={() => setActivityOpen((prev) => !prev)}
          >
            Activity
          </Button>

          <Popover triggerLabel="Menu">
            {(close) => (
              <div className="tandem-popover-menu">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    close();
                    onBackToBoards();
                  }}
                >
                  All boards
                </Button>
                {isOwner ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      close();
                      setInviteDrawerOpen(true);
                    }}
                  >
                    Invite people
                  </Button>
                ) : null}

                {isOwner ? (
                  <form
                    className="tandem-popover-section"
                    onSubmit={(event) => handleRenameBoard(event, close)}
                  >
                    <Input
                      label="Board title"
                      maxLength={80}
                      required
                      value={renameTitle}
                      onChange={(event) => setRenameTitle(event.target.value)}
                    />
                    <Button type="submit" size="sm">
                      Save title
                    </Button>
                  </form>
                ) : null}

                <div className="tandem-popover-section">
                  {isOwner ? (
                    <Button variant="danger" size="sm" onClick={handleDeleteBoard}>
                      Delete board
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      close();
                      onSignOut();
                    }}
                  >
                    Sign out
                  </Button>
                </div>
              </div>
            )}
          </Popover>
        </div>
      </header>

      <ConnectionBanner
        status={connectionStatus}
        onReconnect={() => wsClientRef.current?.reconnectNow()}
      />

      <div className="tandem-board-workspace">
        <BoardAnnouncer store={store} />
        <main className="tandem-board-canvas">
          {boardNotice ? (
            <div className="tandem-board-notice" role="alert">
              <span>{boardNotice.message}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => store.dispatch({ type: 'DISMISS_NOTICE' })}
              >
                Dismiss
              </Button>
            </div>
          ) : null}

          {isViewer ? (
            <div className="tandem-viewer-notice">
              You can view this board. Ask the owner for edit access.
            </div>
          ) : null}

          <BoardCanvas
            store={store}
            canEdit={canEdit}
            membersById={membersById}
            onlineUserIds={onlineUserIds}
            onSelectCard={handleSelectCard}
            onMoveCard={handleMoveCard}
            onMoveColumn={handleMoveColumn}
            onDragPresenceChange={handleDragPresenceChange}
            onCreateColumn={handleCreateColumn}
            onRenameColumn={handleRenameColumn}
            onDeleteColumn={handleDeleteColumn}
            onCreateCard={handleCreateCard}
          />
        </main>

        {activityOpen ? (
          <ActivityRail
            store={store}
            membersById={membersById}
            onlineUserIds={onlineUserIds}
            loadingMore={loadingOlderActivity}
            onClose={() => setActivityOpen(false)}
            onLoadOlder={handleLoadOlderActivity}
          />
        ) : null}
      </div>

      <CardDetailDrawer
        store={store}
        cardId={selectedCardId}
        canEdit={canEdit}
        membersById={membersById}
        onlineUserIds={onlineUserIds}
        onClose={() => setSelectedCardId(null)}
        onUpdateCard={handleUpdateCard}
        onMoveCard={handleMoveCard}
        onDeleteCard={handleDeleteCard}
      />

      <Drawer
        open={inviteDrawerOpen}
        title="Invite people"
        onClose={() => setInviteDrawerOpen(false)}
      >
        <form className="tandem-auth-form" onSubmit={handleCreateInvite}>
          <div className="tandem-field">
            <label className="tandem-field__label" htmlFor="invite-role-select">
              Role
            </label>
            <select
              id="invite-role-select"
              className="tandem-select"
              value={inviteRole}
              onChange={(event) => setInviteRole(event.target.value as InviteRole)}
            >
              <option value="editor">Editor</option>
              <option value="viewer">Viewer</option>
            </select>
          </div>
          <Button type="submit">Create invite link</Button>
        </form>

        {generatedInviteUrl ? (
          <div className="tandem-popover-section">
            <p className="tandem-field__label">Invite link</p>
            <div className="tandem-invite-link-box">{generatedInviteUrl}</div>
            <Button variant="secondary" size="sm" onClick={handleCopyInvite}>
              {copiedInvite ? 'Copied invite link' : 'Copy invite link'}
            </Button>
          </div>
        ) : null}

        <div className="tandem-popover-section">
          <h3 className="tandem-field__label tandem-tabular-num">
            Members ({members.length}/6)
          </h3>
          <ul className="tandem-member-list">
            {members.map((member) => (
              <li key={member.userId} className="tandem-member-list__item">
                <MemberMarker
                  markerIndex={member.markerIndex}
                  online={onlineUserIds.has(member.userId)}
                  name={member.displayName}
                  showName
                />
                <span className="tandem-role-tag">{member.role}</span>
              </li>
            ))}
          </ul>
        </div>
      </Drawer>
    </div>
  );
}
