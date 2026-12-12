import {
  closestCenter,
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
  type ScreenReaderInstructions
} from '@dnd-kit/core';
import {
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates
} from '@dnd-kit/sortable';
import type { BoardMemberState, DragPresence } from '@tandem/shared';
import {
  memo,
  Profiler,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent
} from 'react';
import {
  getCardCurrentAfterId,
  hasCardPositionChanged,
  makeColumnSortId,
  parseColumnDropId,
  parseColumnSortId,
  resolveCardDropTarget,
  resolveColumnDropAfterId
} from '../../lib/dragIntent';
import { CardFlipController } from '../../lib/flip';
import { handleColumnProfilerRender } from '../../lib/profiler';
import { useBoardColumnOrder, type BoardStore } from '../../state/boardStore';
import { Button } from '../Button';
import { Input } from '../Input';
import { CardDragPreview } from './CardDragPreview';
import { ColumnView, type ColumnViewProps } from './ColumnView';

export interface BoardCanvasProps {
  store: BoardStore;
  canEdit: boolean;
  membersById: Readonly<Record<string, BoardMemberState>>;
  onlineUserIds: ReadonlySet<string>;
  onSelectCard: (cardId: string) => void;
  onMoveCard: (cardId: string, toColumnId: string, afterCardId: string | null) => void;
  onMoveColumn: (columnId: string, afterColumnId: string | null) => void;
  onDragPresenceChange?: (drag: DragPresence | null) => void;
  onCreateColumn: (title: string) => void;
  onRenameColumn: (columnId: string, title: string) => void;
  onDeleteColumn: (columnId: string, title: string) => void;
  onCreateCard: (columnId: string, title: string) => void;
}

const ProfiledColumn = memo(function ProfiledColumn(props: ColumnViewProps) {
  return (
    <Profiler id={`column:${props.columnId}`} onRender={handleColumnProfilerRender}>
      <ColumnView {...props} />
    </Profiler>
  );
});

const SCREEN_READER_INSTRUCTIONS: ScreenReaderInstructions = {
  draggable:
    'To pick up a card or column, press Space or Enter. Use the arrow keys to choose a position, Space or Enter to drop, or Escape to cancel.'
};

export const BoardCanvas = memo(function BoardCanvas({
  store,
  canEdit,
  membersById,
  onlineUserIds,
  onSelectCard,
  onMoveCard,
  onMoveColumn,
  onDragPresenceChange,
  onCreateColumn,
  onRenameColumn,
  onDeleteColumn,
  onCreateCard
}: BoardCanvasProps) {
  const columnOrder = useBoardColumnOrder(store);
  const [addingColumn, setAddingColumn] = useState(false);
  const [newColumnTitle, setNewColumnTitle] = useState('');
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [activeColumnId, setActiveColumnId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DragPresence | null>(null);

  const dragInputModeRef = useRef<'pointer' | 'keyboard'>('pointer');
  const columnsContainerRef = useRef<HTMLDivElement | null>(null);
  const flipController = useMemo(() => new CardFlipController(), []);
  const lastDragPresenceRef = useRef<DragPresence | null>(null);
  const lastDragEmitAtRef = useRef(0);
  const dragPresenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const emitDragPresence = useCallback(
    (next: DragPresence | null, immediate = false) => {
      if (!onDragPresenceChange) {
        return;
      }
      if (next === null) {
        if (dragPresenceTimerRef.current !== null) {
          clearTimeout(dragPresenceTimerRef.current);
          dragPresenceTimerRef.current = null;
        }
        if (lastDragPresenceRef.current !== null) {
          lastDragPresenceRef.current = null;
          onDragPresenceChange(null);
        }
        return;
      }

      const prev = lastDragPresenceRef.current;
      if (
        prev &&
        prev.cardId === next.cardId &&
        prev.columnId === next.columnId &&
        prev.afterCardId === next.afterCardId
      ) {
        return;
      }

      const nowMs = Date.now();
      const elapsed = nowMs - lastDragEmitAtRef.current;
      if (immediate || elapsed >= 65) {
        if (dragPresenceTimerRef.current !== null) {
          clearTimeout(dragPresenceTimerRef.current);
          dragPresenceTimerRef.current = null;
        }
        lastDragPresenceRef.current = next;
        lastDragEmitAtRef.current = nowMs;
        onDragPresenceChange(next);
        return;
      }

      lastDragPresenceRef.current = next;
      if (dragPresenceTimerRef.current === null) {
        dragPresenceTimerRef.current = setTimeout(() => {
          dragPresenceTimerRef.current = null;
          if (lastDragPresenceRef.current) {
            lastDragEmitAtRef.current = Date.now();
            onDragPresenceChange(lastDragPresenceRef.current);
          }
        }, 65 - elapsed);
      }
    },
    [onDragPresenceChange]
  );

  useEffect(() => {
    return () => {
      if (dragPresenceTimerRef.current !== null) {
        clearTimeout(dragPresenceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    flipController.setContainer(columnsContainerRef.current);
  }, [flipController, columnOrder.length]);

  useEffect(() => {
    store.attachBeforeViewMutation((action) => {
      if (
        action.type === 'RECEIVE_REJECT' ||
        (action.type === 'ENQUEUE_OP' &&
          (action.entry.op.type === 'card.move' || action.entry.op.type === 'column.move')) ||
        (action.type === 'RECEIVE_OP' &&
          (action.envelope.op.type === 'card.move' ||
            action.envelope.op.type === 'column.move' ||
            action.envelope.op.type === 'card.create' ||
            action.envelope.op.type === 'card.delete'))
      ) {
        flipController.capture();
      }
    });
    return () => {
      store.attachBeforeViewMutation(null);
    };
  }, [store, flipController]);

  useLayoutEffect(() => {
    flipController.play();
  });

  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: 6 },
      onActivation: () => {
        dragInputModeRef.current = 'pointer';
      }
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 150, tolerance: 8 },
      onActivation: () => {
        dragInputModeRef.current = 'pointer';
      }
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      onActivation: () => {
        dragInputModeRef.current = 'keyboard';
      }
    })
  );

  const collisionDetection: CollisionDetection = useCallback((args) => {
    const activeKind = args.active.data.current?.kind;
    if (activeKind === 'column-sort') {
      const colContainers = args.droppableContainers.filter(
        (container) => container.data.current?.kind === 'column-sort'
      );
      return closestCenter({ ...args, droppableContainers: colContainers });
    }

    const cardAndColContainers = args.droppableContainers.filter((container) => {
      const entryKind = container.data.current?.kind;
      return entryKind === 'card' || entryKind === 'column';
    });

    if (args.pointerCoordinates) {
      const pointerHits = pointerWithin({
        ...args,
        droppableContainers: cardAndColContainers
      });
      const containerById = new Map(cardAndColContainers.map((c) => [c.id, c]));
      const cardHit = pointerHits.find(
        (hit) => containerById.get(hit.id)?.data.current?.kind === 'card'
      );
      if (cardHit) {
        return [cardHit];
      }
      if (pointerHits.length > 0) {
        return pointerHits;
      }
    }

    return closestCorners({ ...args, droppableContainers: cardAndColContainers });
  }, []);

  const handleMoveCardWithFlip = useCallback(
    (cardId: string, toColumnId: string, afterCardId: string | null) => {
      flipController.capture();
      onMoveCard(cardId, toColumnId, afterCardId);
    },
    [flipController, onMoveCard]
  );

  const resolveDropFromEvent = useCallback(
    (event: DragOverEvent | DragMoveEvent | DragEndEvent): DragPresence | null => {
      const view = store.getSnapshot().view;
      const activeId = String(event.active.id);
      if (!view || !event.over) {
        return null;
      }
      const translated = event.active.rect.current.translated;
      const activeCenterY = translated ? translated.top + translated.height / 2 : null;
      const activeTop = translated ? translated.top : null;
      const overId = String(event.over.id);

      let firstCardTop: number | null = null;
      const colDropId = parseColumnDropId(overId);
      if (colDropId && typeof document !== 'undefined') {
        const colCards = view.cardOrderByColumn[colDropId] ?? [];
        const firstCardId = colCards.find((id) => id !== activeId);
        if (firstCardId) {
          const el = document.querySelector(`[data-card-id="${firstCardId}"]`);
          firstCardTop = el ? el.getBoundingClientRect().top : null;
        }
      }

      return resolveCardDropTarget({
        state: view,
        activeCardId: activeId,
        overId,
        activeCenterY,
        activeTop,
        overRect: { top: event.over.rect.top, height: event.over.rect.height },
        firstCardTop,
        isKeyboard: dragInputModeRef.current === 'keyboard'
      });
    },
    [store]
  );

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      const kind = event.active.data.current?.kind;
      if (kind === 'column-sort') {
        const colId = parseColumnSortId(String(event.active.id));
        setActiveColumnId(colId);
        setActiveCardId(null);
        setDropTarget(null);
        return;
      }
      const cardId = String(event.active.id);
      setActiveCardId(cardId);
      setActiveColumnId(null);
      setDropTarget(null);
      const view = store.getSnapshot().view;
      if (view) {
        const current = getCardCurrentAfterId(view, cardId);
        if (current) {
          emitDragPresence(
            {
              cardId,
              columnId: current.columnId,
              afterCardId: current.afterCardId
            },
            true
          );
        }
      }
    },
    [emitDragPresence, store]
  );

  const updateDropTarget = useCallback(
    (event: DragOverEvent | DragMoveEvent) => {
      if (event.active.data.current?.kind !== 'card') {
        return;
      }
      const next = resolveDropFromEvent(event);
      if (next) {
        emitDragPresence(next);
      }
      setDropTarget((prev) => {
        if (
          prev?.cardId === next?.cardId &&
          prev?.columnId === next?.columnId &&
          prev?.afterCardId === next?.afterCardId
        ) {
          return prev;
        }
        return next;
      });
    },
    [emitDragPresence, resolveDropFromEvent]
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const kind = event.active.data.current?.kind;
      const view = store.getSnapshot().view;

      if (kind === 'column-sort') {
        const activeColId = parseColumnSortId(String(event.active.id));
        const overColId = event.over ? parseColumnSortId(String(event.over.id)) : null;
        setActiveColumnId(null);
        if (activeColId && overColId && view) {
          const resolved = resolveColumnDropAfterId(view.columnOrder, activeColId, overColId);
          if (resolved) {
            flipController.capture();
            onMoveColumn(resolved.columnId, resolved.afterColumnId);
          }
        }
        return;
      }

      const resolved = resolveDropFromEvent(event);
      setActiveCardId(null);
      setDropTarget(null);
      emitDragPresence(null, true);
      if (view && resolved && hasCardPositionChanged(view, resolved)) {
        handleMoveCardWithFlip(resolved.cardId, resolved.columnId, resolved.afterCardId);
      }
    },
    [emitDragPresence, flipController, handleMoveCardWithFlip, onMoveColumn, resolveDropFromEvent, store]
  );

  const handleDragCancel = useCallback(() => {
    setActiveCardId(null);
    setActiveColumnId(null);
    setDropTarget(null);
    emitDragPresence(null, true);
  }, [emitDragPresence]);

  const dndAnnouncements: Announcements = useMemo(
    () => ({
      onDragStart({ active }) {
        const view = store.getSnapshot().view;
        if (!view) {
          return undefined;
        }
        if (active.data.current?.kind === 'column-sort') {
          const colId = parseColumnSortId(String(active.id));
          const col = colId ? view.columnsById[colId] : undefined;
          return col ? `Picked up column ${col.title}.` : undefined;
        }
        const card = view.cardsById[String(active.id)];
        return card ? `Picked up card ${card.title}.` : undefined;
      },
      onDragOver({ active, over }) {
        const view = store.getSnapshot().view;
        if (!view || !over) {
          return undefined;
        }
        if (active.data.current?.kind === 'column-sort') {
          const colId = parseColumnSortId(String(over.id));
          const col = colId ? view.columnsById[colId] : undefined;
          return col ? `Over column ${col.title}.` : undefined;
        }
        const colDropId = parseColumnDropId(String(over.id));
        if (colDropId) {
          const col = view.columnsById[colDropId];
          return col ? `Over column ${col.title}.` : undefined;
        }
        const overCard = view.cardsById[String(over.id)];
        if (overCard) {
          const col = view.columnsById[overCard.columnId];
          return col ? `Over ${overCard.title} in ${col.title}.` : undefined;
        }
        return undefined;
      },
      onDragEnd({ active, over }) {
        const view = store.getSnapshot().view;
        if (!view || !over) {
          return 'Move cancelled.';
        }
        if (active.data.current?.kind === 'column-sort') {
          const activeCol = view.columnsById[parseColumnSortId(String(active.id)) ?? ''];
          const overCol = view.columnsById[parseColumnSortId(String(over.id)) ?? ''];
          return activeCol && overCol
            ? `Moved column ${activeCol.title} near ${overCol.title}.`
            : undefined;
        }
        const card = view.cardsById[String(active.id)];
        return card ? `Dropped card ${card.title}.` : undefined;
      },
      onDragCancel({ active }) {
        const view = store.getSnapshot().view;
        const card = view?.cardsById[String(active.id)];
        return card ? `Cancelled moving ${card.title}.` : 'Drag cancelled.';
      }
    }),
    [store]
  );

  function handleAddColumnSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = newColumnTitle.trim();
    if (!trimmed) {
      return;
    }
    onCreateColumn(trimmed);
    setNewColumnTitle('');
    setAddingColumn(false);
  }

  const columnSortIds = useMemo(
    () => columnOrder.map((id) => makeColumnSortId(id)),
    [columnOrder]
  );

  const activeCardSourceColumnId = activeCardId
    ? (store.getSnapshot().view?.cardsById[activeCardId]?.columnId ?? null)
    : null;
  const activeOverlayColumn = activeColumnId
    ? store.getSnapshot().view?.columnsById[activeColumnId]
    : undefined;

  if (columnOrder.length === 0) {
    return (
      <section className="tandem-empty-board">
        <p className="tandem-empty-board__copy">
          This board has no columns yet. Add one to start.
        </p>
        {canEdit ? (
          addingColumn ? (
            <form className="tandem-inline-composer" onSubmit={handleAddColumnSubmit}>
              <Input
                label="Column title"
                placeholder="To do"
                maxLength={60}
                required
                autoFocus
                value={newColumnTitle}
                onChange={(event) => setNewColumnTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setAddingColumn(false);
                    setNewColumnTitle('');
                  }
                }}
              />
              <div className="tandem-inline-actions">
                <Button type="submit" size="sm">
                  Add column
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setAddingColumn(false);
                    setNewColumnTitle('');
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <Button size="sm" onClick={() => setAddingColumn(true)}>
              Add column
            </Button>
          )
        ) : null}
      </section>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      accessibility={{
        announcements: dndAnnouncements,
        screenReaderInstructions: SCREEN_READER_INSTRUCTIONS
      }}
      onDragStart={handleDragStart}
      onDragMove={updateDropTarget}
      onDragOver={updateDropTarget}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <div ref={columnsContainerRef} className="tandem-board-columns">
        <SortableContext items={columnSortIds} strategy={horizontalListSortingStrategy}>
          {columnOrder.map((columnId) => (
            <ProfiledColumn
              key={columnId}
              store={store}
              columnId={columnId}
              canEdit={canEdit}
              membersById={membersById}
              onlineUserIds={onlineUserIds}
              dropSlotAfterCardId={
                dropTarget?.columnId === columnId ? dropTarget.afterCardId : undefined
              }
              draggedCardId={
                activeCardId && activeCardSourceColumnId === columnId ? activeCardId : null
              }
              disableCardDrag={activeColumnId !== null}
              disableColumnSort={!canEdit || activeCardId !== null}
              onSelectCard={onSelectCard}
              onMoveCard={handleMoveCardWithFlip}
              onRenameColumn={onRenameColumn}
              onDeleteColumn={onDeleteColumn}
              onCreateCard={onCreateCard}
            />
          ))}
        </SortableContext>

        {canEdit ? (
          <div className="tandem-add-column-slot">
            {addingColumn ? (
              <form className="tandem-add-column-card" onSubmit={handleAddColumnSubmit}>
                <Input
                  label="Column title"
                  placeholder="New column"
                  maxLength={60}
                  required
                  autoFocus
                  value={newColumnTitle}
                  onChange={(event) => setNewColumnTitle(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      setAddingColumn(false);
                      setNewColumnTitle('');
                    }
                  }}
                />
                <div className="tandem-inline-actions">
                  <Button type="submit" size="sm">
                    Add column
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setAddingColumn(false);
                      setNewColumnTitle('');
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            ) : (
              <Button variant="secondary" size="md" onClick={() => setAddingColumn(true)}>
                Add column
              </Button>
            )}
          </div>
        ) : null}
      </div>

      <DragOverlay dropAnimation={null}>
        {activeCardId ? (
          <CardDragPreview
            store={store}
            cardId={activeCardId}
            membersById={membersById}
            onlineUserIds={onlineUserIds}
          />
        ) : activeOverlayColumn ? (
          <section className="tandem-column tandem-column--overlay" aria-hidden="true">
            <header className="tandem-column__header">
              <div className="tandem-column__title-group">
                <h2 className="tandem-column__title">{activeOverlayColumn.title}</h2>
              </div>
            </header>
          </section>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
});
