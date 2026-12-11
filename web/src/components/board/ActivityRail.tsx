import type { BoardMemberState } from '@tandem/shared';
import { memo } from 'react';
import { formatActivityText } from '../../lib/activityFormat';
import { RelativeTime } from '../RelativeTime';
import {
  useActivityItems,
  useActivityNextBeforeSeq,
  type BoardStore
} from '../../state/boardStore';
import { Button } from '../Button';
import { MemberMarker } from '../MemberMarker';

export interface ActivityRailProps {
  store: BoardStore;
  membersById: Readonly<Record<string, BoardMemberState>>;
  onlineUserIds: ReadonlySet<string>;
  loadingMore: boolean;
  onClose: () => void;
  onLoadOlder: () => void;
}

export const ActivityRail = memo(function ActivityRail({
  store,
  membersById,
  onlineUserIds,
  loadingMore,
  onClose,
  onLoadOlder
}: ActivityRailProps) {
  const items = useActivityItems(store);
  const nextBeforeSeq = useActivityNextBeforeSeq(store);

  return (
    <aside className="tandem-activity-rail" aria-label="Activity">
      <div className="tandem-activity-rail__header">
        <h2 className="tandem-activity-rail__title">Activity</h2>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
      <div className="tandem-activity-rail__body">
        {items.length === 0 ? (
          <p className="tandem-activity-rail__empty">No activity recorded yet.</p>
        ) : (
          <ul className="tandem-activity-list">
            {items.map((item) => {
              const liveMember = membersById[item.actorId];
              const actorName = liveMember?.displayName ?? item.actorDisplayName;
              const markerIndex = liveMember?.markerIndex ?? item.actorMarkerIndex ?? 0;
              const resolvedItem =
                liveMember && liveMember.displayName !== item.actorDisplayName
                  ? { ...item, actorDisplayName: liveMember.displayName }
                  : item;
              return (
                <li key={item.opId} className="tandem-activity-entry">
                  <span className="tandem-activity-entry__marker">
                    <MemberMarker
                      markerIndex={markerIndex}
                      online={onlineUserIds.has(item.actorId)}
                      name={actorName}
                      size={14}
                    />
                  </span>
                  <div className="tandem-activity-entry__content">
                    <p className="tandem-activity-entry__text">
                      {formatActivityText(resolvedItem)}
                    </p>
                    <span className="tandem-activity-entry__time">
                      <RelativeTime timestamp={item.createdAt} />
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {nextBeforeSeq !== null ? (
          <div className="tandem-activity-rail__more">
            <Button variant="secondary" size="sm" disabled={loadingMore} onClick={onLoadOlder}>
              {loadingMore ? 'Loading...' : 'Load older'}
            </Button>
          </div>
        ) : null}
      </div>
    </aside>
  );
});
