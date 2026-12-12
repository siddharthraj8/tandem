import type { AuthResponse, BoardListItem } from '@tandem/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '../components/Button';
import { Input } from '../components/Input';
import { MemberMarker } from '../components/MemberMarker';
import {
  acceptBoardInvite,
  ApiRequestError,
  createBoard,
  createDemoBoard,
  fetchBoards
} from '../net/apiClient';

export interface BoardsListPageProps {
  session: AuthResponse;
  onOpenBoard: (boardId: string) => void;
  onSignOut: () => void;
  onUnauthorized: () => void;
}

function extractInviteToken(rawInput: string): string {
  const trimmed = rawInput.trim();
  try {
    const url = new URL(trimmed);
    const match = /\/invite\/([^/]+)/.exec(url.pathname);
    if (match?.[1]) {
      return decodeURIComponent(match[1]);
    }
  } catch {
    return trimmed.replace(/^.*\/invite\//, '');
  }
  return trimmed;
}

export function BoardsListPage({
  session,
  onOpenBoard,
  onSignOut,
  onUnauthorized
}: BoardsListPageProps) {
  const [boards, setBoards] = useState<BoardListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState('');
  const [inviteValue, setInviteValue] = useState('');
  const [showJoinForm, setShowJoinForm] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [startingDemo, setStartingDemo] = useState(false);

  async function handleTryDemo() {
    setErrorMessage(null);
    setStartingDemo(true);
    try {
      const board = await createDemoBoard(session.token);
      onOpenBoard(board.id);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setErrorMessage(err instanceof Error ? err.message : 'Could not start demo board.');
    } finally {
      setStartingDemo(false);
    }
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchBoards(session.token)
      .then((list) => {
        if (active) {
          setBoards(list);
          setErrorMessage(null);
        }
      })
      .catch((err) => {
        if (!active) {
          return;
        }
        if (err instanceof ApiRequestError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setErrorMessage(err instanceof Error ? err.message : 'Could not load boards.');
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [session.token, onUnauthorized]);

  async function handleCreateBoard(event: FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      return;
    }
    setErrorMessage(null);
    setCreating(true);
    try {
      const board = await createBoard(session.token, trimmed);
      setTitle('');
      onOpenBoard(board.id);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setErrorMessage(err instanceof Error ? err.message : 'Could not create board.');
    } finally {
      setCreating(false);
    }
  }

  async function handleAcceptInvite(event: FormEvent) {
    event.preventDefault();
    const token = extractInviteToken(inviteValue);
    if (!token) {
      return;
    }
    setErrorMessage(null);
    setJoining(true);
    try {
      const accepted = await acceptBoardInvite(session.token, token);
      onOpenBoard(accepted.boardId);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setErrorMessage(err instanceof Error ? err.message : 'Could not join board.');
    } finally {
      setJoining(false);
    }
  }

  return (
    <div className="tandem-boards-page">
      <header className="tandem-topbar">
        <div className="tandem-topbar__left">
          <span className="tandem-topbar__brand">Tandem</span>
        </div>
        <div className="tandem-topbar__right">
          <span className="tandem-role-tag">{session.user.displayName}</span>
          <Button variant="ghost" size="sm" onClick={onSignOut}>
            Sign out
          </Button>
        </div>
      </header>

      <main className="tandem-boards-main">
        <section className="tandem-boards-header">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <h1 className="tandem-boards-heading">Boards</h1>
            <div className="tandem-inline-actions">
              <Button variant="secondary" size="sm" disabled={startingDemo} onClick={handleTryDemo}>
                {startingDemo ? 'Starting demo...' : 'Try the demo'}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setShowJoinForm((prev) => !prev)}
              >
                {showJoinForm ? 'Hide invite form' : 'Join with invite'}
              </Button>
            </div>
          </div>

          <form className="tandem-create-board-form" onSubmit={handleCreateBoard}>
            <div className="tandem-create-board-form__field">
              <Input
                label="New board title"
                placeholder="Sprint board"
                maxLength={80}
                required
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <Button type="submit" disabled={creating}>
              {creating ? 'Creating...' : 'Create board'}
            </Button>
          </form>

          {showJoinForm ? (
            <form className="tandem-invite-join-panel" onSubmit={handleAcceptInvite}>
              <Input
                label="Invite link or token"
                placeholder="Paste invite link"
                required
                value={inviteValue}
                onChange={(event) => setInviteValue(event.target.value)}
              />
              <div>
                <Button type="submit" variant="secondary" size="sm" disabled={joining}>
                  {joining ? 'Joining...' : 'Join board'}
                </Button>
              </div>
            </form>
          ) : null}
        </section>

        {errorMessage ? (
          <div className="tandem-alert" role="alert">
            {errorMessage}
          </div>
        ) : null}

        {loading ? (
          <p className="tandem-auth-subtitle">Loading boards...</p>
        ) : boards.length === 0 ? (
          <div className="tandem-empty-board">
            <p className="tandem-empty-board__copy">
              No boards yet. Create one above or join with an invite link.
            </p>
          </div>
        ) : (
          <ul className="tandem-board-list">
            {boards.map((board) => (
              <li key={board.id}>
                <button
                  type="button"
                  className="tandem-board-row"
                  onClick={() => onOpenBoard(board.id)}
                >
                  <span className="tandem-board-row__title">{board.title}</span>
                  <span className="tandem-board-row__meta">
                    <MemberMarker markerIndex={board.markerIndex} size={14} />
                    <span className="tandem-role-tag">{board.role}</span>
                    <span className="tabular-nums">{board.seq} ops</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
