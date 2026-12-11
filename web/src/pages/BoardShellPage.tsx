import type { AuthResponse, BoardState, InviteRole } from '@tandem/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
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
  fetchBoardSnapshot,
  renameBoard
} from '../net/apiClient';
import { TandemWsClient, type ConnectionStatus } from '../net/wsClient';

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
  const [boardState, setBoardState] = useState<BoardState | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(() => new Set([session.user.id]));
  const [activityOpen, setActivityOpen] = useState<boolean>(() => window.innerWidth >= 1024);
  const [inviteDrawerOpen, setInviteDrawerOpen] = useState(false);
  const [inviteRole, setInviteRole] = useState<InviteRole>('editor');
  const [generatedInviteUrl, setGeneratedInviteUrl] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [renameTitle, setRenameTitle] = useState('');

  const lastSeqRef = useRef(0);
  const wsClientRef = useRef<TandemWsClient | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMessage(null);

    fetchBoardSnapshot(session.token, boardId)
      .then((snapshot) => {
        if (!active) {
          return;
        }
        lastSeqRef.current = snapshot.seq;
        setBoardState(snapshot.state);
        setRenameTitle(snapshot.state.board.title);

        const client = new TandemWsClient({
          boardId,
          getToken: () => session.token,
          getLastSeq: () => lastSeqRef.current,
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
            if (!active) {
              return;
            }
            if (message.type === 'replay') {
              lastSeqRef.current = Math.max(lastSeqRef.current, message.seq);
            } else if (message.type === 'snapshot') {
              lastSeqRef.current = message.seq;
              setBoardState(message.state);
            } else if (message.type === 'op') {
              lastSeqRef.current = Math.max(lastSeqRef.current, message.seq);
            } else if (message.type === 'presence') {
              const online = new Set<string>();
              for (const member of message.members) {
                if (member.online) {
                  online.add(member.userId);
                }
              }
              setOnlineUserIds(online);
            }
          }
        });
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
        setErrorMessage(err instanceof Error ? err.message : 'Board not found.');
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
      wsClientRef.current?.stop();
      wsClientRef.current = null;
    };
  }, [boardId, session.token, onBackToBoards, onUnauthorized]);

  const currentMember = boardState?.members.find((m) => m.userId === session.user.id);
  const isOwner = currentMember?.role === 'owner';
  const isViewer = currentMember?.role === 'viewer';

  async function handleCreateInvite(event: FormEvent) {
    event.preventDefault();
    try {
      const created = await createBoardInvite(session.token, boardId, { role: inviteRole });
      setGeneratedInviteUrl(`${window.location.origin}/invite/${created.token}`);
      setCopiedInvite(false);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not create invite.');
    }
  }

  async function handleCopyInvite() {
    if (!generatedInviteUrl) {
      return;
    }
    await navigator.clipboard.writeText(generatedInviteUrl);
    setCopiedInvite(true);
  }

  async function handleRename(event: FormEvent, closePopover: () => void) {
    event.preventDefault();
    const trimmed = renameTitle.trim();
    if (!trimmed) {
      return;
    }
    try {
      const updated = await renameBoard(session.token, boardId, trimmed);
      setBoardState((prev) =>
        prev
          ? {
              ...prev,
              board: { ...prev.board, title: updated.title }
            }
          : prev
      );
      closePopover();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not rename board.');
    }
  }

  async function handleDeleteBoard() {
    try {
      await deleteBoard(session.token, boardId);
      onBackToBoards();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not delete board.');
    }
  }

  if (loading) {
    return (
      <div className="tandem-board-shell">
        <header className="tandem-topbar">
          <div className="tandem-topbar__left">
            <button type="button" className="tandem-link-btn tandem-topbar__brand" onClick={onBackToBoards}>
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

  if (!boardState) {
    return (
      <div className="tandem-board-shell">
        <header className="tandem-topbar">
          <div className="tandem-topbar__left">
            <button type="button" className="tandem-link-btn tandem-topbar__brand" onClick={onBackToBoards}>
              Tandem
            </button>
          </div>
        </header>
        <main className="tandem-board-canvas">
          <div className="tandem-alert" role="alert">
            {errorMessage ?? 'Board not found.'}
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
          <h1 className="tandem-topbar__board-title">{boardState.board.title}</h1>
        </div>

        <div className="tandem-topbar__right">
          <div className="tandem-marker-cluster" aria-label="Board members">
            {boardState.members.map((member) => (
              <MemberMarker
                key={member.userId}
                markerIndex={member.markerIndex}
                online={onlineUserIds.has(member.userId)}
                name={member.displayName}
                size={16}
              />
            ))}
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
                    onSubmit={(event) => handleRename(event, close)}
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
        <main className="tandem-board-canvas">
          {errorMessage ? (
            <div className="tandem-alert" role="alert">
              {errorMessage}
            </div>
          ) : null}

          {isViewer ? (
            <div className="tandem-viewer-notice">
              You can view this board. Ask the owner for edit access.
            </div>
          ) : null}

          {boardState.columnOrder.length === 0 ? (
            <section className="tandem-empty-board">
              <p className="tandem-empty-board__copy">
                This board has no columns yet. Add one to start.
              </p>
            </section>
          ) : null}
        </main>

        {activityOpen ? (
          <aside className="tandem-activity-rail" aria-label="Activity">
            <div className="tandem-activity-rail__header">
              <h2 className="tandem-activity-rail__title">Activity</h2>
              <Button variant="ghost" size="sm" onClick={() => setActivityOpen(false)}>
                Close
              </Button>
            </div>
            <div className="tandem-activity-rail__body">
              <p>No activity recorded yet.</p>
            </div>
          </aside>
        ) : null}
      </div>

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
          <h3 className="tandem-field__label">Members ({boardState.members.length}/6)</h3>
          <ul className="tandem-member-list">
            {boardState.members.map((member) => (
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
