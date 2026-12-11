import { useEffect, useState } from 'react';
import { formatRelativeTime, subscribeTimeTick } from '../lib/time';

export function RelativeTime({ timestamp }: { timestamp: string }) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setNowMs(Date.now());
    return subscribeTimeTick(() => setNowMs(Date.now()));
  }, [timestamp]);

  return (
    <time className="tandem-tabular-num" dateTime={timestamp}>
      {formatRelativeTime(timestamp, nowMs)}
    </time>
  );
}
