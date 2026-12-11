import type { ConnectionStatus } from '../net/wsClient';
import { Button } from './Button';

export interface ConnectionBannerProps {
  status: ConnectionStatus;
  onReconnect: () => void;
}

export function ConnectionBanner({ status, onReconnect }: ConnectionBannerProps) {
  if (status === 'connected' || status === 'connecting' || status === 'idle') {
    return null;
  }

  return (
    <div className="tandem-connection-banner" role="status" aria-live="polite">
      <span>Connection lost. Edits you make now will be sent when you&apos;re back.</span>
      <Button variant="secondary" size="sm" onClick={onReconnect}>
        Reconnect
      </Button>
    </div>
  );
}
