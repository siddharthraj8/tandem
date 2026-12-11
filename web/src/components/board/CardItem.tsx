import type { BoardMemberState } from '@tandem/shared';
import { memo } from 'react';
import { RelativeTime } from '../RelativeTime';
import { useCard, type BoardStore } from '../../state/boardStore';
import { MemberMarker } from '../MemberMarker';

export interface CardItemProps {
  store: BoardStore;
  cardId: string;
  membersById: Readonly<Record<string, BoardMemberState>>;
  onlineUserIds: ReadonlySet<string>;
  onSelectCard: (cardId: string) => void;
}

export const CardItem = memo(function CardItem({
  store,
  cardId,
  membersById,
  onlineUserIds,
  onSelectCard
}: CardItemProps) {
  const card = useCard(store, cardId);
  if (!card) {
    return null;
  }

  const lastActor = membersById[card.updatedBy];
  const actorName = lastActor?.displayName ?? 'Member';
  const markerIndex = lastActor?.markerIndex ?? 0;
  const preview = card.description.trim();

  return (
    <button
      type="button"
      className="tandem-card"
      data-card-id={card.id}
      onClick={() => onSelectCard(card.id)}
    >
      <span className="tandem-card__title">{card.title}</span>
      {preview.length > 0 ? <span className="tandem-card__preview">{preview}</span> : null}
      <span className="tandem-card__footer">
        <MemberMarker
          markerIndex={markerIndex}
          online={onlineUserIds.has(card.updatedBy)}
          name={actorName}
          showName
          size={13}
        />
        <RelativeTime timestamp={card.updatedAt} />
      </span>
    </button>
  );
});
