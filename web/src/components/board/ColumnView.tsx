import { useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import type { BoardMemberState } from '@tandem/shared';
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent
} from 'react';
import { getMarkerSpec } from '../../design/markers';
import {
  CARD_NO_DESC_OUTER_HEIGHT,
  CARD_WITH_DESC_OUTER_HEIGHT,
  computeVirtualWindow,
  DEFAULT_CARD_OUTER_HEIGHT,
  VIRTUALIZE_CARD_THRESHOLD
} from '../../lib/columnVirtualizer';
import { makeColumnDropId, makeColumnSortId } from '../../lib/dragIntent';
import {
  useCard,
  useColumn,
  useColumnCardIds,
  useColumnRemoteDrag,
  type BoardStore
} from '../../state/boardStore';
import { Button } from '../Button';
import { Input } from '../Input';
import { MemberMarker } from '../MemberMarker';
import { Popover } from '../Popover';
import { CardItem } from './CardItem';

export interface ColumnViewProps {
  store: BoardStore;
  columnId: string;
  canEdit: boolean;
  membersById: Readonly<Record<string, BoardMemberState>>;
  onlineUserIds: ReadonlySet<string>;
  dropSlotAfterCardId: string | null | undefined;
  draggedCardId: string | null;
  disableCardDrag: boolean;
  disableColumnSort: boolean;
  onSelectCard: (cardId: string) => void;
  onMoveCard: (cardId: string, toColumnId: string, afterCardId: string | null) => void;
  onRenameColumn: (columnId: string, title: string) => void;
  onDeleteColumn: (columnId: string, title: string) => void;
  onCreateCard: (columnId: string, title: string) => void;
}

function RemoteDragSlot({
  actorName,
  markerIndex,
  cardTitle
}: {
  actorName: string;
  markerIndex: number;
  cardTitle: string;
}) {
  const spec = getMarkerSpec(markerIndex);
  return (
    <div className="tandem-remote-drag-slot" data-remote-drag-slot="true" aria-hidden="true">
      <div
        className="tandem-drop-slot tandem-drop-slot--remote"
        style={{ borderColor: spec.color }}
      />
      <div className="tandem-card tandem-remote-drag-ghost" style={{ borderColor: spec.color }}>
        <div className="tandem-remote-drag-ghost__flag">
          <MemberMarker markerIndex={spec.index} online name={actorName} showName size={12} />
        </div>
        <span className="tandem-card__title">{cardTitle}</span>
      </div>
    </div>
  );
}

interface ColumnCardsBodyProps {
  store: BoardStore;
  columnId: string;
  canEdit: boolean;
  membersById: Readonly<Record<string, BoardMemberState>>;
  onlineUserIds: ReadonlySet<string>;
  dropSlotAfterCardId: string | null | undefined;
  draggedCardId: string | null;
  disableCardDrag: boolean;
  setDropBodyRef: (node: HTMLElement | null) => void;
  onSelectCard: (cardId: string) => void;
  onMoveCard: (cardId: string, toColumnId: string, afterCardId: string | null) => void;
}

const ColumnCardsBody = memo(function ColumnCardsBody({
  store,
  columnId,
  canEdit,
  membersById,
  onlineUserIds,
  dropSlotAfterCardId,
  draggedCardId,
  disableCardDrag,
  setDropBodyRef,
  onSelectCard,
  onMoveCard
}: ColumnCardsBodyProps) {
  const cardIds = useColumnCardIds(store, columnId);
  const remoteDrag = useColumnRemoteDrag(store, columnId);
  const remoteDragCard = useCard(store, remoteDrag?.cardId ?? '');

  const scrollElRef = useRef<HTMLDivElement | null>(null);
  const heightsRef = useRef<Map<string, number>>(new Map());
  const rowObserverRef = useRef<ResizeObserver | null>(null);
  const rowCardMapRef = useRef<WeakMap<Element, string>>(new WeakMap());
  const observedRowsRef = useRef<WeakSet<Element>>(new WeakSet());
  const pendingMeasureRafRef = useRef<number | null>(null);
  const pendingScrollRafRef = useRef<number | null>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);
  const [measureVersion, setMeasureVersion] = useState(0);

  const shouldVirtualize = cardIds.length > VIRTUALIZE_CARD_THRESHOLD;

  const scheduleMeasureBump = useCallback(() => {
    if (pendingMeasureRafRef.current !== null || typeof requestAnimationFrame === 'undefined') {
      return;
    }
    pendingMeasureRafRef.current = requestAnimationFrame(() => {
      pendingMeasureRafRef.current = null;
      setMeasureVersion((v) => v + 1);
    });
  }, []);

  useEffect(() => {
    if (!shouldVirtualize || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const cardId = rowCardMapRef.current.get(entry.target);
        if (!cardId) {
          continue;
        }
        const blockHeight = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
        const rounded = Math.round(blockHeight);
        if (rounded <= 0) {
          continue;
        }
        const prev = heightsRef.current.get(cardId);
        if (prev === undefined || Math.abs(prev - rounded) >= 1) {
          heightsRef.current.set(cardId, rounded);
          changed = true;
        }
      }
      if (changed) {
        scheduleMeasureBump();
      }
    });
    rowObserverRef.current = observer;
    observedRowsRef.current = new WeakSet();

    return () => {
      observer.disconnect();
      rowObserverRef.current = null;
      if (pendingMeasureRafRef.current !== null) {
        cancelAnimationFrame(pendingMeasureRafRef.current);
        pendingMeasureRafRef.current = null;
      }
    };
  }, [shouldVirtualize, scheduleMeasureBump]);

  useEffect(() => {
    if (!shouldVirtualize) {
      return;
    }
    const observer = rowObserverRef.current;
    const scrollEl = scrollElRef.current;
    if (!observer || !scrollEl) {
      return;
    }
    for (const row of scrollEl.querySelectorAll('[data-virtual-row-card-id]')) {
      const cardId = row.getAttribute('data-virtual-row-card-id');
      if (!cardId) {
        continue;
      }
      rowCardMapRef.current.set(row, cardId);
      if (!observedRowsRef.current.has(row)) {
        observedRowsRef.current.add(row);
        observer.observe(row);
      }
    }
  });

  useEffect(() => {
    const scrollEl = scrollElRef.current;
    if (!shouldVirtualize || !scrollEl) {
      return;
    }
    const updateViewport = () => {
      const nextHeight = scrollEl.clientHeight;
      if (nextHeight > 0) {
        setViewportHeight((prev) => (Math.abs(prev - nextHeight) >= 1 ? nextHeight : prev));
      }
    };
    updateViewport();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const viewportObserver = new ResizeObserver(updateViewport);
    viewportObserver.observe(scrollEl);
    return () => {
      viewportObserver.disconnect();
    };
  }, [shouldVirtualize]);

  useEffect(() => {
    return () => {
      if (pendingScrollRafRef.current !== null) {
        cancelAnimationFrame(pendingScrollRafRef.current);
      }
    };
  }, []);

  const attachBodyRef = useCallback(
    (node: HTMLDivElement | null) => {
      scrollElRef.current = node;
      setDropBodyRef(node);
      if (node && node.clientHeight > 0) {
        setViewportHeight((prev) => (Math.abs(prev - node.clientHeight) >= 1 ? node.clientHeight : prev));
      }
    },
    [setDropBodyRef]
  );

  const handleScroll = useCallback(() => {
    const el = scrollElRef.current;
    if (!shouldVirtualize || !el) {
      return;
    }
    if (pendingScrollRafRef.current !== null || typeof requestAnimationFrame === 'undefined') {
      return;
    }
    pendingScrollRafRef.current = requestAnimationFrame(() => {
      pendingScrollRafRef.current = null;
      if (scrollElRef.current) {
        setScrollTop(scrollElRef.current.scrollTop);
      }
    });
  }, [shouldVirtualize]);

  const getEstimatedHeight = useCallback(
    (cardId: string) => {
      const cached = heightsRef.current.get(cardId);
      if (cached !== undefined) {
        return cached;
      }
      const card = store.getSnapshot().view?.cardsById[cardId];
      if (!card) {
        return DEFAULT_CARD_OUTER_HEIGHT;
      }
      return card.description.trim().length > 0
        ? CARD_WITH_DESC_OUTER_HEIGHT
        : CARD_NO_DESC_OUTER_HEIGHT;
    },
    [store]
  );

  const virtualWindow = useMemo(
    () =>
      measureVersion >= 0
        ? computeVirtualWindow({
            itemIds: cardIds,
            scrollTop,
            viewportHeight,
            getEstimatedHeight
          })
        : computeVirtualWindow({
            itemIds: cardIds,
            scrollTop,
            viewportHeight,
            getEstimatedHeight
          }),
    [cardIds, scrollTop, viewportHeight, getEstimatedHeight, measureVersion]
  );

  const visibleSlice = useMemo(() => {
    if (!virtualWindow.virtualized) {
      return cardIds as string[];
    }
    return cardIds.slice(virtualWindow.startIndex, virtualWindow.endIndex + 1);
  }, [cardIds, virtualWindow.virtualized, virtualWindow.startIndex, virtualWindow.endIndex]);

  const visibleContainsDragged =
    draggedCardId !== null && visibleSlice.includes(draggedCardId);
  const pinOutOfWindowDragged =
    virtualWindow.virtualized && draggedCardId !== null && !visibleContainsDragged;

  const sortableItems = useMemo(() => {
    if (!virtualWindow.virtualized) {
      return visibleSlice;
    }
    return pinOutOfWindowDragged && draggedCardId ? [...visibleSlice, draggedCardId] : visibleSlice;
  }, [virtualWindow.virtualized, visibleSlice, pinOutOfWindowDragged, draggedCardId]);

  const showDropSlot = dropSlotAfterCardId !== undefined;
  const remoteActor = remoteDrag ? membersById[remoteDrag.actorId] : undefined;
  const showRemoteDrag = remoteDrag !== undefined && remoteDragCard !== undefined;

  let remoteAnchorMatched = false;
  if (showRemoteDrag && remoteDrag.afterCardId !== null) {
    remoteAnchorMatched = visibleSlice.includes(remoteDrag.afterCardId);
  }

  const showTopLocalSlot =
    showDropSlot && dropSlotAfterCardId === null && (!virtualWindow.virtualized || virtualWindow.startIndex === 0);
  const showTopRemoteSlot =
    showRemoteDrag && remoteDrag.afterCardId === null && (!virtualWindow.virtualized || virtualWindow.startIndex === 0);

  return (
    <div ref={attachBodyRef} className="tandem-column__body" onScroll={handleScroll}>
      <SortableContext id={columnId} items={sortableItems} strategy={verticalListSortingStrategy}>
        {cardIds.length === 0 ? (
          <p className="tandem-column__empty">Nothing here. Drag a card in or add one.</p>
        ) : (
          <div
            className={
              virtualWindow.virtualized
                ? 'tandem-column__cards tandem-column__cards--virtual'
                : 'tandem-column__cards'
            }
          >
            {virtualWindow.virtualized && virtualWindow.topSpacerPx > 0 ? (
              <div
                className="tandem-virtual-spacer"
                style={{ height: `${virtualWindow.topSpacerPx}px` }}
                aria-hidden="true"
              />
            ) : null}

            {showTopLocalSlot ? (
              <div
                className={
                  virtualWindow.virtualized
                    ? 'tandem-drop-slot tandem-drop-slot--virtual-top'
                    : 'tandem-drop-slot'
                }
                data-drop-slot="true"
                aria-hidden="true"
              />
            ) : null}
            {showTopRemoteSlot ? (
              <RemoteDragSlot
                actorName={remoteActor?.displayName ?? 'Teammate'}
                markerIndex={remoteActor?.markerIndex ?? 0}
                cardTitle={remoteDragCard.title}
              />
            ) : null}

            {visibleSlice.map((cardId) => {
              const renderSlotAfter = showDropSlot && dropSlotAfterCardId === cardId;
              const renderRemoteAfter = showRemoteDrag && remoteDrag.afterCardId === cardId;

              if (virtualWindow.virtualized) {
                return (
                  <div
                    key={cardId}
                    data-virtual-row-card-id={cardId}
                    className="tandem-virtual-row"
                  >
                    <CardItem
                      store={store}
                      cardId={cardId}
                      canEdit={canEdit}
                      disableDrag={disableCardDrag}
                      membersById={membersById}
                      onlineUserIds={onlineUserIds}
                      onSelectCard={onSelectCard}
                      onMoveCard={onMoveCard}
                    />
                    {renderSlotAfter ? (
                      <div
                        className="tandem-drop-slot tandem-drop-slot--virtual-after"
                        data-drop-slot="true"
                        aria-hidden="true"
                      />
                    ) : null}
                    {renderRemoteAfter ? (
                      <RemoteDragSlot
                        actorName={remoteActor?.displayName ?? 'Teammate'}
                        markerIndex={remoteActor?.markerIndex ?? 0}
                        cardTitle={remoteDragCard.title}
                      />
                    ) : null}
                  </div>
                );
              }

              return (
                <Fragment key={cardId}>
                  <CardItem
                    store={store}
                    cardId={cardId}
                    canEdit={canEdit}
                    disableDrag={disableCardDrag}
                    membersById={membersById}
                    onlineUserIds={onlineUserIds}
                    onSelectCard={onSelectCard}
                    onMoveCard={onMoveCard}
                  />
                  {renderSlotAfter ? (
                    <div className="tandem-drop-slot" data-drop-slot="true" aria-hidden="true" />
                  ) : null}
                  {renderRemoteAfter ? (
                    <RemoteDragSlot
                      actorName={remoteActor?.displayName ?? 'Teammate'}
                      markerIndex={remoteActor?.markerIndex ?? 0}
                      cardTitle={remoteDragCard.title}
                    />
                  ) : null}
                </Fragment>
              );
            })}

            {virtualWindow.virtualized && virtualWindow.bottomSpacerPx > 0 ? (
              <div
                className="tandem-virtual-spacer"
                style={{ height: `${virtualWindow.bottomSpacerPx}px` }}
                aria-hidden="true"
              />
            ) : null}

            {pinOutOfWindowDragged && draggedCardId ? (
              <div className="tandem-virtual-pinned-drag" aria-hidden="true">
                <CardItem
                  store={store}
                  cardId={draggedCardId}
                  canEdit={canEdit}
                  disableDrag={disableCardDrag}
                  membersById={membersById}
                  onlineUserIds={onlineUserIds}
                  onSelectCard={onSelectCard}
                  onMoveCard={onMoveCard}
                />
              </div>
            ) : null}

            {showRemoteDrag &&
            !virtualWindow.virtualized &&
            remoteDrag.afterCardId !== null &&
            !remoteAnchorMatched ? (
              <RemoteDragSlot
                actorName={remoteActor?.displayName ?? 'Teammate'}
                markerIndex={remoteActor?.markerIndex ?? 0}
                cardTitle={remoteDragCard.title}
              />
            ) : null}
          </div>
        )}
      </SortableContext>

      <div
        data-column-drop-tail={columnId}
        className={
          cardIds.length === 0
            ? 'tandem-column__drop-tail tandem-column__drop-tail--empty'
            : 'tandem-column__drop-tail'
        }
      >
        {showDropSlot && cardIds.length === 0 ? (
          <div className="tandem-drop-slot" data-drop-slot="true" aria-hidden="true" />
        ) : null}
        {showRemoteDrag && cardIds.length === 0 ? (
          <RemoteDragSlot
            actorName={remoteActor?.displayName ?? 'Teammate'}
            markerIndex={remoteActor?.markerIndex ?? 0}
            cardTitle={remoteDragCard.title}
          />
        ) : null}
      </div>
    </div>
  );
});

export const ColumnView = memo(function ColumnView({
  store,
  columnId,
  canEdit,
  membersById,
  onlineUserIds,
  dropSlotAfterCardId,
  draggedCardId,
  disableCardDrag,
  disableColumnSort,
  onSelectCard,
  onMoveCard,
  onRenameColumn,
  onDeleteColumn,
  onCreateCard
}: ColumnViewProps) {
  const column = useColumn(store, columnId);
  const cardIds = useColumnCardIds(store, columnId);

  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [addingCard, setAddingCard] = useState(false);
  const [newCardTitle, setNewCardTitle] = useState('');

  const {
    attributes: sortAttrs,
    listeners: sortListeners,
    setNodeRef: setColumnSortRef,
    isDragging: isColumnDragging
  } = useSortable({
    id: makeColumnSortId(columnId),
    data: {
      kind: 'column-sort',
      columnId
    },
    disabled: disableColumnSort
  });

  const { setNodeRef: setDropBodyRef } = useDroppable({
    id: makeColumnDropId(columnId),
    data: {
      kind: 'column',
      columnId
    },
    disabled: !canEdit || disableCardDrag
  });

  if (!column) {
    return null;
  }

  function startRenaming(closeMenu: () => void) {
    closeMenu();
    setTitleDraft(column!.title);
    setRenaming(true);
  }

  function handleRenameSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      return;
    }
    if (trimmed !== column!.title) {
      onRenameColumn(column!.id, trimmed);
    }
    setRenaming(false);
  }

  function handleCreateCardSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = newCardTitle.trim();
    if (!trimmed) {
      return;
    }
    onCreateCard(column!.id, trimmed);
    setNewCardTitle('');
    setAddingCard(false);
  }

  return (
    <section
      ref={setColumnSortRef}
      className={isColumnDragging ? 'tandem-column tandem-column--dragging' : 'tandem-column'}
      data-column-id={column.id}
      aria-label={column.title}
    >
      <header className="tandem-column__header">
        {renaming ? (
          <form className="tandem-column__rename-form" onSubmit={handleRenameSubmit}>
            <Input
              label="Column title"
              aria-label="Column title"
              maxLength={60}
              required
              autoFocus
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setRenaming(false);
                }
              }}
            />
            <div className="tandem-inline-actions">
              <Button type="submit" size="sm">
                Save
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setRenaming(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <>
            <div className="tandem-column__title-group">
              <h2 className="tandem-column__title">{column.title}</h2>
              <span className="tandem-column__count tandem-tabular-num">{cardIds.length}</span>
            </div>
            {canEdit ? (
              <div className="tandem-column__header-actions">
                <button
                  type="button"
                  className="tandem-column__handle"
                  aria-label={`Reorder column ${column.title}`}
                  {...sortAttrs}
                  {...sortListeners}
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
                <Popover
                  triggerLabel="Options"
                  panelLabel={`Options for ${column.title}`}
                  triggerVariant="ghost"
                  triggerSize="sm"
                  align="end"
                >
                  {(close) => (
                    <div className="tandem-popover-menu">
                      <Button variant="ghost" size="sm" onClick={() => startRenaming(close)}>
                        Rename column
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => {
                          close();
                          onDeleteColumn(column.id, column.title);
                        }}
                      >
                        Delete column
                      </Button>
                    </div>
                  )}
                </Popover>
              </div>
            ) : null}
          </>
        )}
      </header>

      <ColumnCardsBody
        store={store}
        columnId={column.id}
        canEdit={canEdit}
        membersById={membersById}
        onlineUserIds={onlineUserIds}
        dropSlotAfterCardId={dropSlotAfterCardId}
        draggedCardId={draggedCardId}
        disableCardDrag={disableCardDrag}
        setDropBodyRef={setDropBodyRef}
        onSelectCard={onSelectCard}
        onMoveCard={onMoveCard}
      />

      {canEdit ? (
        <footer className="tandem-column__footer">
          {addingCard ? (
            <form className="tandem-inline-composer" onSubmit={handleCreateCardSubmit}>
              <Input
                label="Card title"
                placeholder="Write a card title"
                maxLength={200}
                required
                autoFocus
                value={newCardTitle}
                onChange={(event) => setNewCardTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setAddingCard(false);
                    setNewCardTitle('');
                  }
                }}
              />
              <div className="tandem-inline-actions">
                <Button type="submit" size="sm">
                  Add card
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setAddingCard(false);
                    setNewCardTitle('');
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => setAddingCard(true)}>
              Add card
            </Button>
          )}
        </footer>
      ) : null}
    </section>
  );
});
