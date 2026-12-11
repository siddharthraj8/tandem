const listeners = new Set<() => void>();
let intervalId: ReturnType<typeof setInterval> | null = null;

export function subscribeTimeTick(listener: () => void): () => void {
  listeners.add(listener);
  if (intervalId === null && typeof window !== 'undefined') {
    intervalId = setInterval(() => {
      for (const fn of listeners) {
        fn();
      }
    }, 30_000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
  };
}

export function formatRelativeTime(isoTimestamp: string, nowMs: number = Date.now()): string {
  const timestampMs = Date.parse(isoTimestamp);
  if (Number.isNaN(timestampMs)) {
    return '';
  }
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) {
    return 'Just now';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin}m ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return `${diffHours}h ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) {
    return `${diffDays}d ago`;
  }
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(
    new Date(timestampMs)
  );
}
