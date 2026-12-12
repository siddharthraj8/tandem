import type { BoardMemberState } from '@tandem/shared';
import { useCard, type BoardStore } from '../../state/boardStore';
import { MemberMarker } from '../MemberMarker';
import { RelativeTime } from '../RelativeTime';

export interface CardDragPreviewProps {
  store: BoardStore;
  cardId: string;
  membersById: Readonly<Record<string, BoardMemberState>>;
  onlineUserIds: ReadonlySet<string>;
}

export function CardDragPreview({
  store,
  cardId,
  membersById,
  onlineUserIds
}: CardDragPreviewProps) {
  const card = useCard(store, cardId);
  if (!card) {
    return null;
  }

  const lastActor = membersById[card.updatedBy];
  const actorName = lastActor?.displayName ?? 'Member';
  const markerIndex = lastActor?.markerIndex ?? 0;
  const preview = card.description.trim();

  return (
    <article className="tandem-card tandem-card--overlay" aria-hidden="true">
      <div className="tandem-card__title">{card.title}</div>
      {preview.length > 0 ? <div className="tandem-card__preview">{preview}</div> : null}
      <div className="tandem-card__footer">
        <MemberMarker
          markerIndex={markerIndex}
          online={onlineUserIds.has(card.updatedBy)}
          name={actorName}
          showName
          size={13}
        />
        <RelativeTime timestamp={card.updatedAt} />
      </div>
    </article>
  );
}
