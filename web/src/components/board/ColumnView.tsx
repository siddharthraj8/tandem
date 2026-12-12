import { useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import type { BoardMemberState } from '@tandem/shared';
import { Fragment, memo, useState, type FormEvent } from 'react';
import {
  computeDropSlotIndex,
  makeColumnDropId,
  makeColumnSortId
} from '../../lib/dragIntent';
import { useColumn, useColumnCardIds, type BoardStore } from '../../state/boardStore';
import { Button } from '../Button';
import { Input } from '../Input';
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

  const { setNodeRef: setDropTailRef } = useDroppable({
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

  const showDropSlot = dropSlotAfterCardId !== undefined;
  const visibleCards = draggedCardId ? cardIds.filter((id) => id !== draggedCardId) : cardIds;
  const slotIndex = showDropSlot
    ? computeDropSlotIndex(cardIds, draggedCardId, dropSlotAfterCardId)
    : -1;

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
                <Popover triggerLabel="Options" triggerVariant="ghost" triggerSize="sm" align="end">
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

      <div className="tandem-column__body">
        <SortableContext id={column.id} items={[...cardIds]} strategy={verticalListSortingStrategy}>
          {cardIds.length === 0 ? (
            <p className="tandem-column__empty">Nothing here. Drag a card in or add one.</p>
          ) : (
            <div className="tandem-column__cards">
              {showDropSlot && slotIndex === 0 ? (
                <div className="tandem-drop-slot" data-drop-slot="true" aria-hidden="true" />
              ) : null}
              {cardIds.map((cardId) => {
                const visibleIdx = visibleCards.indexOf(cardId);
                const renderSlotAfter =
                  showDropSlot && visibleIdx !== -1 && slotIndex === visibleIdx + 1;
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
                  </Fragment>
                );
              })}
            </div>
          )}
        </SortableContext>

        <div
          ref={setDropTailRef}
          data-column-drop-tail={column.id}
          className={
            cardIds.length === 0
              ? 'tandem-column__drop-tail tandem-column__drop-tail--empty'
              : 'tandem-column__drop-tail'
          }
        >
          {showDropSlot && cardIds.length === 0 ? (
            <div className="tandem-drop-slot" data-drop-slot="true" aria-hidden="true" />
          ) : null}
        </div>
      </div>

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
