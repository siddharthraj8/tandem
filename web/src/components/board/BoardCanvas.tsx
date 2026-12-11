import type { BoardMemberState } from '@tandem/shared';
import { memo, Profiler, useState, type FormEvent } from 'react';
import { handleColumnProfilerRender } from '../../lib/profiler';
import { useBoardColumnOrder, type BoardStore } from '../../state/boardStore';
import { Button } from '../Button';
import { Input } from '../Input';
import { ColumnView, type ColumnViewProps } from './ColumnView';

export interface BoardCanvasProps {
  store: BoardStore;
  canEdit: boolean;
  membersById: Readonly<Record<string, BoardMemberState>>;
  onlineUserIds: ReadonlySet<string>;
  onSelectCard: (cardId: string) => void;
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

export const BoardCanvas = memo(function BoardCanvas({
  store,
  canEdit,
  membersById,
  onlineUserIds,
  onSelectCard,
  onCreateColumn,
  onRenameColumn,
  onDeleteColumn,
  onCreateCard
}: BoardCanvasProps) {
  const columnOrder = useBoardColumnOrder(store);
  const [addingColumn, setAddingColumn] = useState(false);
  const [newColumnTitle, setNewColumnTitle] = useState('');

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
    <div className="tandem-board-columns">
      {columnOrder.map((columnId) => (
        <ProfiledColumn
          key={columnId}
          store={store}
          columnId={columnId}
          canEdit={canEdit}
          membersById={membersById}
          onlineUserIds={onlineUserIds}
          onSelectCard={onSelectCard}
          onRenameColumn={onRenameColumn}
          onDeleteColumn={onDeleteColumn}
          onCreateCard={onCreateCard}
        />
      ))}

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
  );
});
