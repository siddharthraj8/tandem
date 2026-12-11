import type { BoardMemberState } from '@tandem/shared';
import { memo, useState, type FormEvent } from 'react';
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
  onSelectCard: (cardId: string) => void;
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
  onSelectCard,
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
    <section className="tandem-column" data-column-id={column.id} aria-label={column.title}>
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
            ) : null}
          </>
        )}
      </header>

      <div className="tandem-column__body">
        {cardIds.length === 0 ? (
          <p className="tandem-column__empty">Nothing here. Drag a card in or add one.</p>
        ) : (
          <div className="tandem-column__cards">
            {cardIds.map((cardId) => (
              <CardItem
                key={cardId}
                store={store}
                cardId={cardId}
                membersById={membersById}
                onlineUserIds={onlineUserIds}
                onSelectCard={onSelectCard}
              />
            ))}
          </div>
        )}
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
