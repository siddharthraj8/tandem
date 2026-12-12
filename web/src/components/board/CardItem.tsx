import { useSortable } from '@dnd-kit/sortable';
import type { BoardMemberState } from '@tandem/shared';
import { memo, type KeyboardEvent, type MouseEvent, type TouchEvent } from 'react';
import { useBoardSelector, useCard, type BoardStore } from '../../state/boardStore';
import { Button } from '../Button';
import { MemberMarker } from '../MemberMarker';
import { Popover } from '../Popover';
import { RelativeTime } from '../RelativeTime';

export interface CardMoveTargetColumn {
  id: string;
  title: string;
  lastCardId: string | null;
}

export interface CardItemProps {
  store: BoardStore;
  cardId: string;
  canEdit: boolean;
  disableDrag?: boolean;
  membersById: Readonly<Record<string, BoardMemberState>>;
  onlineUserIds: ReadonlySet<string>;
  onSelectCard: (cardId: string) => void;
  onMoveCard: (cardId: string, toColumnId: string, afterCardId: string | null) => void;
}

export const CardItem = memo(function CardItem({
  store,
  cardId,
  canEdit,
  disableDrag = false,
  membersById,
  onlineUserIds,
  onSelectCard,
  onMoveCard
}: CardItemProps) {
  const card = useCard(store, cardId);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useSortable({
    id: cardId,
    data: {
      kind: 'card',
      cardId,
      columnId: card?.columnId ?? ''
    },
    disabled: !canEdit || disableDrag
  });

  if (!card) {
    return null;
  }

  const lastActor = membersById[card.updatedBy];
  const actorName = lastActor?.displayName ?? 'Member';
  const markerIndex = lastActor?.markerIndex ?? 0;
  const preview = card.description.trim();

  const handleSurfaceMouseDown =
    canEdit && !disableDrag && listeners?.onMouseDown
      ? (event: MouseEvent<HTMLElement>) => {
          listeners.onMouseDown?.(event);
        }
      : undefined;
  const handleSurfaceTouchStart =
    canEdit && !disableDrag && listeners?.onTouchStart
      ? (event: TouchEvent<HTMLElement>) => {
          listeners.onTouchStart?.(event);
        }
      : undefined;
  const handleActivatorKeyDown =
    canEdit && !disableDrag && listeners?.onKeyDown
      ? (event: KeyboardEvent<HTMLButtonElement>) => {
          listeners.onKeyDown?.(event);
        }
      : undefined;

  return (
    <article
      ref={setNodeRef}
      className={isDragging ? 'tandem-card tandem-card--dragging' : 'tandem-card'}
      data-card-id={card.id}
      onMouseDown={handleSurfaceMouseDown}
      onTouchStart={handleSurfaceTouchStart}
    >
      <div className="tandem-card__top">
        <button
          type="button"
          className="tandem-card__body-btn"
          onClick={() => onSelectCard(card.id)}
        >
          <span className="tandem-card__title">{card.title}</span>
          {preview.length > 0 ? <span className="tandem-card__preview">{preview}</span> : null}
        </button>

        {canEdit ? (
          <button
            ref={setActivatorNodeRef}
            type="button"
            className="tandem-card__handle"
            aria-label={`Drag ${card.title}`}
            {...attributes}
            onKeyDown={handleActivatorKeyDown}
          >
            <svg width="10" height="14" viewBox="0 0 10 14" aria-hidden="true">
              <circle cx="2.5" cy="2.5" r="1.25" fill="currentColor" />
              <circle cx="7.5" cy="2.5" r="1.25" fill="currentColor" />
              <circle cx="2.5" cy="7" r="1.25" fill="currentColor" />
              <circle cx="7.5" cy="7" r="1.25" fill="currentColor" />
              <circle cx="2.5" cy="11.5" r="1.25" fill="currentColor" />
              <circle cx="7.5" cy="11.5" r="1.25" fill="currentColor" />
            </svg>
          </button>
        ) : null}
      </div>

      <div className="tandem-card__footer">
        <span className="tandem-card__author">
          <MemberMarker
            markerIndex={markerIndex}
            online={onlineUserIds.has(card.updatedBy)}
            name={actorName}
            showName
            size={13}
          />
        </span>

        <div
          className="tandem-card__footer-actions"
          data-no-dnd="true"
          onMouseDown={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <RelativeTime timestamp={card.updatedAt} />
          {canEdit ? (
            <CardMovePopover
              store={store}
              cardId={card.id}
              currentColumnId={card.columnId}
              onMoveCard={onMoveCard}
            />
          ) : null}
        </div>
      </div>
    </article>
  );
});

function CardMovePopover({
  store,
  cardId,
  currentColumnId,
  onMoveCard
}: {
  store: BoardStore;
  cardId: string;
  currentColumnId: string;
  onMoveCard: (cardId: string, toColumnId: string, afterCardId: string | null) => void;
}) {
  return (
    <Popover triggerLabel="Move to" triggerVariant="ghost" triggerSize="sm" align="end">
      {(close) => (
        <CardMoveMenuContent
          store={store}
          cardId={cardId}
          currentColumnId={currentColumnId}
          onMoveCard={(toColumnId, afterCardId) => {
            close();
            onMoveCard(cardId, toColumnId, afterCardId);
          }}
        />
      )}
    </Popover>
  );
}

const EMPTY_IDS: string[] = [];

function CardMoveMenuContent({
  store,
  cardId,
  currentColumnId,
  onMoveCard
}: {
  store: BoardStore;
  cardId: string;
  currentColumnId: string;
  onMoveCard: (toColumnId: string, afterCardId: string | null) => void;
}) {
  const columnIds = useBoardSelector(store, (state) => state.view?.columnOrder ?? EMPTY_IDS);
  const columnsById = useBoardSelector(store, (state) => state.view?.columnsById);
  const cardOrderByColumn = useBoardSelector(store, (state) => state.view?.cardOrderByColumn);

  const sameColumnIds = cardOrderByColumn?.[currentColumnId] ?? [];
  const currentIndex = sameColumnIds.indexOf(cardId);
  const canMoveUp = currentIndex > 0;
  const canMoveDown = currentIndex !== -1 && currentIndex < sameColumnIds.length - 1;
  const otherColumns = columnIds.filter((id) => id !== currentColumnId);

  return (
    <div className="tandem-move-menu" role="group" aria-label="Move card options">
      {canMoveUp || canMoveDown ? (
        <div className="tandem-move-menu__section">
          <span className="tandem-move-menu__label">In this column</span>
          <div className="tandem-inline-actions">
            <Button
              variant="secondary"
              size="sm"
              disabled={!canMoveUp}
              onClick={() => {
                const afterId = currentIndex >= 2 ? (sameColumnIds[currentIndex - 2] ?? null) : null;
                onMoveCard(currentColumnId, afterId);
              }}
            >
              Move up
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!canMoveDown}
              onClick={() => {
                const afterId = sameColumnIds[currentIndex + 1] ?? null;
                onMoveCard(currentColumnId, afterId);
              }}
            >
              Move down
            </Button>
          </div>
        </div>
      ) : null}

      {otherColumns.length > 0 ? (
        <div className="tandem-move-menu__section">
          <span className="tandem-move-menu__label">To another column</span>
          <div className="tandem-move-menu__targets">
            {otherColumns.map((colId) => {
              const col = columnsById?.[colId];
              if (!col) {
                return null;
              }
              const colCards = cardOrderByColumn?.[colId] ?? [];
              const afterCardId = colCards.length > 0 ? (colCards[colCards.length - 1] ?? null) : null;
              return (
                <Button
                  key={colId}
                  variant="ghost"
                  size="sm"
                  className="tandem-move-menu__item"
                  onClick={() => onMoveCard(colId, afterCardId)}
                >
                  {col.title}
                </Button>
              );
            })}
          </div>
        </div>
      ) : null}

      {!canMoveUp && !canMoveDown && otherColumns.length === 0 ? (
        <span className="tandem-move-menu__label">No other positions available.</span>
      ) : null}
    </div>
  );
}
