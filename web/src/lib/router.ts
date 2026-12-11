import { useCallback, useEffect, useState } from 'react';

export type AppRoute =
  | { kind: 'login' }
  | { kind: 'register' }
  | { kind: 'boards' }
  | { kind: 'board'; boardId: string }
  | { kind: 'invite'; token: string };

export function parsePathname(pathname: string): AppRoute {
  if (pathname === '/login') {
    return { kind: 'login' };
  }
  if (pathname === '/register') {
    return { kind: 'register' };
  }
  const boardMatch = /^\/boards\/([^/]+)$/.exec(pathname);
  if (boardMatch?.[1]) {
    return { kind: 'board', boardId: decodeURIComponent(boardMatch[1]) };
  }
  const inviteMatch = /^\/invite\/([^/]+)$/.exec(pathname);
  if (inviteMatch?.[1]) {
    return { kind: 'invite', token: decodeURIComponent(inviteMatch[1]) };
  }
  return { kind: 'boards' };
}

export function useAppRoute() {
  const [pathname, setPathname] = useState<string>(() => window.location.pathname);

  useEffect(() => {
    const onPopState = () => {
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((nextPath: string, replace = false) => {
    if (replace) {
      window.history.replaceState(null, '', nextPath);
    } else {
      window.history.pushState(null, '', nextPath);
    }
    setPathname(window.location.pathname);
  }, []);

  return {
    route: parsePathname(pathname),
    pathname,
    navigate
  };
}
