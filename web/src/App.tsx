import type { AcceptInviteResponse, AuthResponse } from '@tandem/shared';
import { useCallback, useEffect, useState } from 'react';
import { Button } from './components/Button';
import { useAppRoute } from './lib/router';
import { clearStoredSession, loadStoredSession, saveStoredSession } from './lib/session';
import { acceptBoardInvite } from './net/apiClient';
import { BoardShellPage } from './pages/BoardShellPage';
import { BoardsListPage } from './pages/BoardsListPage';
import { RegisterPage } from './pages/RegisterPage';
import { SignInPage } from './pages/SignInPage';

const pendingInviteAccepts = new Map<string, Promise<AcceptInviteResponse>>();

function acceptBoardInviteOnce(token: string, inviteToken: string): Promise<AcceptInviteResponse> {
  const key = `${token}:${inviteToken}`;
  const existing = pendingInviteAccepts.get(key);
  if (existing) {
    return existing;
  }
  const promise = acceptBoardInvite(token, inviteToken)
    .then((result) => {
      setTimeout(() => {
        if (pendingInviteAccepts.get(key) === promise) {
          pendingInviteAccepts.delete(key);
        }
      }, 2000);
      return result;
    })
    .catch((err) => {
      if (pendingInviteAccepts.get(key) === promise) {
        pendingInviteAccepts.delete(key);
      }
      throw err;
    });
  pendingInviteAccepts.set(key, promise);
  return promise;
}

export function App() {
  const { route, pathname, navigate } = useAppRoute();
  const [session, setSession] = useState<AuthResponse | null>(() => loadStoredSession());
  const [pendingRedirect, setPendingRedirect] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const handleAuthSuccess = useCallback(
    (nextSession: AuthResponse) => {
      saveStoredSession(nextSession);
      setSession(nextSession);
      const target = pendingRedirect ?? '/';
      setPendingRedirect(null);
      navigate(target, true);
    },
    [navigate, pendingRedirect]
  );

  const handleDemoStarted = useCallback(
    (nextSession: AuthResponse, boardId: string) => {
      saveStoredSession(nextSession);
      setSession(nextSession);
      setPendingRedirect(null);
      navigate(`/boards/${boardId}`, true);
    },
    [navigate]
  );

  const handleSignOut = useCallback(() => {
    clearStoredSession();
    setSession(null);
    navigate('/login', true);
  }, [navigate]);

  useEffect(() => {
    if (!session && route.kind !== 'login' && route.kind !== 'register') {
      if (pathname !== '/') {
        setPendingRedirect(pathname);
      }
      navigate('/login', true);
      return;
    }
    if (session && (route.kind === 'login' || route.kind === 'register')) {
      navigate('/', true);
    }
  }, [session, route.kind, pathname, navigate]);

  useEffect(() => {
    if (!session || route.kind !== 'invite') {
      return;
    }
    let active = true;
    setInviteError(null);
    acceptBoardInviteOnce(session.token, route.token)
      .then((accepted) => {
        if (active) {
          navigate(`/boards/${accepted.boardId}`, true);
        }
      })
      .catch((err) => {
        if (active) {
          setInviteError(err instanceof Error ? err.message : 'Could not accept invite.');
        }
      });
    return () => {
      active = false;
    };
  }, [session, route, navigate]);

  if (!session) {
    if (route.kind === 'register') {
      return (
        <RegisterPage
          onSuccess={handleAuthSuccess}
          onDemoStarted={handleDemoStarted}
          onSwitchToLogin={() => navigate('/login')}
        />
      );
    }
    return (
      <SignInPage
        onSuccess={handleAuthSuccess}
        onDemoStarted={handleDemoStarted}
        onSwitchToRegister={() => navigate('/register')}
      />
    );
  }

  if (route.kind === 'invite') {
    return (
      <main className="tandem-auth-page">
        <div className="tandem-auth-frame">
          <section className="tandem-auth-card">
            <h1 className="tandem-auth-title">Joining board</h1>
            {inviteError ? (
              <>
                <div className="tandem-alert" role="alert">
                  {inviteError}
                </div>
                <Button variant="secondary" onClick={() => navigate('/', true)}>
                  Back to boards
                </Button>
              </>
            ) : (
              <p className="tandem-auth-subtitle">Accepting your invite...</p>
            )}
          </section>
        </div>
      </main>
    );
  }

  if (route.kind === 'board') {
    return (
      <BoardShellPage
        boardId={route.boardId}
        session={session}
        onBackToBoards={() => navigate('/')}
        onSignOut={handleSignOut}
        onUnauthorized={handleSignOut}
      />
    );
  }

  return (
    <BoardsListPage
      session={session}
      onOpenBoard={(boardId) => navigate(`/boards/${boardId}`)}
      onSignOut={handleSignOut}
      onUnauthorized={handleSignOut}
    />
  );
}
