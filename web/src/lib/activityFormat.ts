import type { ActivityItem } from '@tandem/shared';

export function formatActivityText(item: ActivityItem): string {
  const actor = item.actorDisplayName;
  const { op } = item;

  switch (op.type) {
    case 'column.create':
      return `${actor} added column "${op.title}"`;
    case 'column.rename':
      return `${actor} renamed column "${op.previousTitle}" to "${op.title}"`;
    case 'column.move':
      return `${actor} moved column "${op.title}"`;
    case 'column.delete':
      return `${actor} deleted column "${op.title}"`;
    case 'card.create':
      return `${actor} added "${op.title}" to ${op.columnTitle}`;
    case 'card.update':
      if (op.title !== undefined && op.description !== undefined) {
        return `${actor} updated title and description on "${op.titleSnapshot}"`;
      }
      if (op.title !== undefined) {
        return `${actor} renamed a card to "${op.title}"`;
      }
      return `${actor} updated description on "${op.titleSnapshot}"`;
    case 'card.move':
      if (op.fromColumnId === op.toColumnId) {
        return `${actor} reordered "${op.title}" in ${op.toColumnTitle}`;
      }
      return `${actor} moved "${op.title}" from ${op.fromColumnTitle} to ${op.toColumnTitle}`;
    case 'card.delete':
      return `${actor} deleted "${op.title}" from ${op.columnTitle}`;
  }
}
