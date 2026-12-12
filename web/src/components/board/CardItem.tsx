import { useSortable } from '@dnd-kit/sortable';
import type { BoardMemberState } from '@tandem/shared';
import {
  memo,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type TouchEvent
} from 'react';
import { getMarkerSpec } from '../../design/markers';
import { prefersReducedMotion } from '../../lib/flip';
import {
  useBoardSelector,
  useCard,
  useCardRemoteEditingUserId,
  useCardRemoteMoveHighlight,
  useIsCardRemoteDragged,
  type BoardStore
} from '../../state/boardStore';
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
  const remoteEditingUserId = useCardRemoteEditingUserId(store, cardId);
  const isRemoteDragged = useIsCardRemoteDragged(store, cardId);
  const remoteMoveHighlight = useCardRemoteMoveHighlight(store, cardId);

  const [activeMoveHighlight, setActiveMoveHighlight] = useState<{
    color: string;
    seq: number;
  } | null>(null);
  const lastHighlightSeqRef = useRef<number | null>(null);

  useEffect(() => {
    if (!remoteMoveHighlight) {
      return;
    }
    if (lastHighlightSeqRef.current === remoteMoveHighlight.seq) {
      return;
    }
    lastHighlightSeqRef.current = remoteMoveHighlight.seq;
    if (prefersReducedMotion()) {
      setActiveMoveHighlight(null);
      return;
    }
    const actor = membersById[remoteMoveHighlight.actorId];
    const spec = getMarkerSpec(actor?.markerIndex ?? 0);
    setActiveMoveHighlight({ color: spec.color, seq: remoteMoveHighlight.seq });
    const timer = setTimeout(() => {
      setActiveMoveHighlight((prev) =>
        prev?.seq === remoteMoveHighlight.seq ? null : prev
      );
    }, 1250);
    return () => {
      clearTimeout(timer);
    };
  }, [remoteMoveHighlight, membersById]);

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

  const editingActor = remoteEditingUserId ? membersById[remoteEditingUserId] : undefined;
  const editingSpec = editingActor ? getMarkerSpec(editingActor.markerIndex) : null;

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

  const classNames = ['tandem-card'];
  if (isDragging) {
    classNames.push('tandem-card--dragging');
  }
  if (isRemoteDragged) {
    classNames.push('tandem-card--remote-dragging');
  }
  if (editingSpec) {
    classNames.push('tandem-card--remote-editing');
  }

  const cardStyle = editingSpec
    ? ({ '--remote-edit-color': editingSpec.color } as CSSProperties)
    : undefined;

  return (
    <article
      ref={setNodeRef}
      className={classNames.join(' ')}
      style={cardStyle}
      data-card-id={card.id}
      data-remote-editing={editingActor ? editingActor.displayName : undefined}
      data-remote-dragged={isRemoteDragged ? 'true' : undefined}
      onMouseDown={handleSurfaceMouseDown}
      onTouchStart={handleSurfaceTouchStart}
    >
      {editingSpec ? (
        <span
          className="tandem-card__edit-notch"
          style={{ backgroundColor: editingSpec.color }}
          aria-hidden="true"
        />
      ) : null}

      {activeMoveHighlight ? (
        <span
          key={activeMoveHighlight.seq}
          className="tandem-card__move-stripe"
          style={{ backgroundColor: activeMoveHighlight.color }}
          data-remote-move-highlight="true"
          aria-hidden="true"
        />
      ) : null}

      {editingActor && editingSpec ? (
        <div
          className="tandem-card__editing-flag"
          style={{ borderColor: editingSpec.color }}
        >
          <MemberMarker
            markerIndex={editingSpec.index}
            online
            name={editingActor.displayName}
            showName
            size={12}
          />
          <span>editing</span>
        </div>
      ) : null}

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

const EMPTY_IDS: string[] = [];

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

  const sameColumnIds = cardOrderByColumn?.[currentColumnId] ?? EMPTY_IDS;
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
              const colCards = cardOrderByColumn?.[colId] ?? EMPTY_IDS;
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
