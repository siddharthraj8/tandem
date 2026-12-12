import { useBoardAnnouncement, type BoardStore } from '../../state/boardStore';

export function BoardAnnouncer({ store }: { store: BoardStore }) {
  const announcement = useBoardAnnouncement(store);
  return (
    <div
      className="sr-only"
      data-testid="board-announcer"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {announcement}
    </div>
  );
}
