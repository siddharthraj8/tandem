import type { BoardMemberState } from '@tandem/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  useBoardColumnOrder,
  useBoardSelector,
  useCard,
  useColumn,
  useDescriptionConflict,
  type BoardStore
} from '../../state/boardStore';
import { Button } from '../Button';
import { Drawer } from '../Drawer';
import { Input, TextArea } from '../Input';
import { MemberMarker } from '../MemberMarker';
import { RelativeTime } from '../RelativeTime';

export interface CardDetailDrawerProps {
  store: BoardStore;
  cardId: string | null;
  canEdit: boolean;
  membersById: Readonly<Record<string, BoardMemberState>>;
  onlineUserIds: ReadonlySet<string>;
  onClose: () => void;
  onUpdateCard: (input: {
    cardId: string;
    title?: string;
    description?: string;
    baseDescVersion?: number;
    titleSnapshot: string;
  }) => void;
  onMoveCard: (cardId: string, toColumnId: string, afterCardId: string | null) => void;
  onDeleteCard: (cardId: string, title: string) => void;
}

export function CardDetailDrawer({
  store,
  cardId,
  canEdit,
  membersById,
  onlineUserIds,
  onClose,
  onUpdateCard,
  onMoveCard,
  onDeleteCard
}: CardDetailDrawerProps) {
  const card = useCard(store, cardId ?? '');
  const column = useColumn(store, card?.columnId ?? '');
  const columnOrder = useBoardColumnOrder(store);
  const columnsById = useBoardSelector(store, (state) => state.view?.columnsById);
  const cardOrderByColumn = useBoardSelector(store, (state) => state.view?.cardOrderByColumn);
  const conflict = useDescriptionConflict(store);

  const [titleDraft, setTitleDraft] = useState('');
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const [baseDescVersion, setBaseDescVersion] = useState(0);
  const [titleDirty, setTitleDirty] = useState(false);
  const [descDirty, setDescDirty] = useState(false);
  const [moveColumnId, setMoveColumnId] = useState('');
  const prevCardIdRef = useRef<string | null>(null);
  const prevCardColumnIdRef = useRef<string>('');

  useEffect(() => {
    if (cardId !== prevCardIdRef.current) {
      prevCardIdRef.current = cardId;
      if (!cardId || !card) {
        prevCardColumnIdRef.current = '';
        setTitleDraft('');
        setDescriptionDraft('');
        setBaseDescVersion(0);
        setTitleDirty(false);
        setDescDirty(false);
        setMoveColumnId('');
        return;
      }
      prevCardColumnIdRef.current = card.columnId;
      setTitleDraft(card.title);
      setDescriptionDraft(card.description);
      setBaseDescVersion(card.descVersion);
      setTitleDirty(false);
      setDescDirty(false);
      setMoveColumnId(card.columnId);
      return;
    }

    if (!card || !cardId) {
      return;
    }
    if (!titleDirty && card.title !== titleDraft) {
      setTitleDraft(card.title);
    }
    if (!descDirty && !conflict) {
      if (card.description !== descriptionDraft) {
        setDescriptionDraft(card.description);
      }
      if (card.descVersion !== baseDescVersion) {
        setBaseDescVersion(card.descVersion);
      }
    }
    if (card.columnId !== prevCardColumnIdRef.current) {
      prevCardColumnIdRef.current = card.columnId;
      setMoveColumnId(card.columnId);
    }
  }, [
    card,
    cardId,
    titleDirty,
    descDirty,
    conflict,
    titleDraft,
    descriptionDraft,
    baseDescVersion
  ]);

  const activeConflict = conflict && cardId && conflict.cardId === cardId ? conflict : null;

  function handleSave(event: FormEvent) {
    event.preventDefault();
    if (!card || !canEdit) {
      return;
    }
    const trimmedTitle = titleDraft.trim();
    if (!trimmedTitle) {
      return;
    }

    const titleChanged = trimmedTitle !== card.title;
    const descChanged = descriptionDraft !== card.description || descDirty;
    if (!titleChanged && !descChanged) {
      return;
    }

    onUpdateCard({
      cardId: card.id,
      ...(titleChanged ? { title: trimmedTitle } : {}),
      ...(descChanged ? { description: descriptionDraft, baseDescVersion } : {}),
      titleSnapshot: trimmedTitle
    });
    setTitleDirty(false);
    setDescDirty(false);
    if (descChanged) {
      setBaseDescVersion((prev) => prev + 1);
    }
  }

  function handleKeepMine() {
    if (!card || !activeConflict || !canEdit) {
      return;
    }
    const trimmedTitle = titleDraft.trim() || card.title;
    const titleChanged = trimmedTitle !== card.title;
    store.dispatch({ type: 'CLEAR_CONFLICT' });
    onUpdateCard({
      cardId: card.id,
      ...(titleChanged ? { title: trimmedTitle } : {}),
      description: activeConflict.attemptedDescription,
      baseDescVersion: activeConflict.latestDescVersion,
      titleSnapshot: trimmedTitle
    });
    setDescriptionDraft(activeConflict.attemptedDescription);
    setBaseDescVersion(activeConflict.latestDescVersion + 1);
    setDescDirty(false);
    setTitleDirty(false);
  }

  function handleUseTheirs() {
    if (!activeConflict) {
      return;
    }
    setDescriptionDraft(activeConflict.latestDescription);
    setBaseDescVersion(activeConflict.latestDescVersion);
    setDescDirty(false);
    store.dispatch({ type: 'CLEAR_CONFLICT' });
  }

  function handleDrawerMove() {
    if (!card || !canEdit || !moveColumnId || moveColumnId === card.columnId) {
      return;
    }
    const targetIds = cardOrderByColumn?.[moveColumnId] ?? [];
    const afterCardId = targetIds.length > 0 ? (targetIds[targetIds.length - 1] ?? null) : null;
    onMoveCard(card.id, moveColumnId, afterCardId);
  }

  const lastActor = card ? membersById[card.updatedBy] : undefined;

  return (
    <Drawer
      open={cardId !== null}
      title={column ? `Card in ${column.title}` : 'Card details'}
      onClose={() => {
        if (activeConflict) {
          store.dispatch({ type: 'CLEAR_CONFLICT' });
        }
        onClose();
      }}
    >
      {!card ? (
        <div className="tandem-alert" role="alert">
          This card is no longer on the board.
        </div>
      ) : (
        <form className="tandem-card-drawer-form" onSubmit={handleSave}>
          <Input
            label="Title"
            maxLength={200}
            required
            disabled={!canEdit}
            value={titleDraft}
            onChange={(event) => {
              setTitleDraft(event.target.value);
              setTitleDirty(true);
            }}
          />

          <TextArea
            label="Description"
            maxLength={10000}
            disabled={!canEdit}
            placeholder={canEdit ? 'Add context or acceptance criteria' : 'No description'}
            value={descriptionDraft}
            onChange={(event) => {
              setDescriptionDraft(event.target.value);
              setDescDirty(true);
            }}
          />

          {activeConflict ? (
            <div className="tandem-conflict-box" role="alert">
              <p className="tandem-conflict-box__message">{activeConflict.conflictMessage}</p>
              <div className="tandem-conflict-box__diff">
                <div>
                  <span className="tandem-field__label">Latest saved</span>
                  <p className="tandem-conflict-box__text">
                    {activeConflict.latestDescription || '(empty)'}
                  </p>
                </div>
                <div>
                  <span className="tandem-field__label">Your draft</span>
                  <p className="tandem-conflict-box__text">
                    {activeConflict.attemptedDescription || '(empty)'}
                  </p>
                </div>
              </div>
              <div className="tandem-inline-actions">
                <Button size="sm" onClick={handleKeepMine}>
                  Keep mine
                </Button>
                <Button variant="secondary" size="sm" onClick={handleUseTheirs}>
                  Use theirs
                </Button>
              </div>
            </div>
          ) : null}

          {canEdit && columnOrder.length > 1 ? (
            <div className="tandem-card-drawer-move">
              <div className="tandem-field">
                <label className="tandem-field__label" htmlFor="drawer-move-column">
                  Column
                </label>
                <div className="tandem-inline-actions">
                  <select
                    id="drawer-move-column"
                    className="tandem-select"
                    value={moveColumnId}
                    onChange={(event) => setMoveColumnId(event.target.value)}
                  >
                    {columnOrder.map((colId) => {
                      const col = columnsById?.[colId];
                      return col ? (
                        <option key={colId} value={colId}>
                          {col.title}
                        </option>
                      ) : null;
                    })}
                  </select>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!moveColumnId || moveColumnId === card.columnId}
                    onClick={handleDrawerMove}
                  >
                    Move to
                  </Button>
                </div>
              </div>
            </div>
          ) : null}

          <div className="tandem-card-drawer-meta">
            <MemberMarker
              markerIndex={lastActor?.markerIndex ?? 0}
              online={onlineUserIds.has(card.updatedBy)}
              name={lastActor?.displayName ?? 'Member'}
              showName
              size={14}
            />
            <RelativeTime timestamp={card.updatedAt} />
          </div>

          {canEdit ? (
            <div className="tandem-card-drawer-actions">
              <Button type="submit" disabled={activeConflict !== null}>
                Save changes
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  onDeleteCard(card.id, card.title);
                  onClose();
                }}
              >
                Delete card
              </Button>
            </div>
          ) : (
            <p className="tandem-auth-subtitle">
              You can view this board. Ask the owner for edit access.
            </p>
          )}
        </form>
      )}
    </Drawer>
  );
}
