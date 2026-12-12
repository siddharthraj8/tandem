export interface RelativeBox {
  left: number;
  top: number;
}

export interface FlipDelta {
  dx: number;
  dy: number;
}

export const FLIP_DURATION_MS = 180;
export const FLIP_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const MAX_FLIP_ELEMENTS = 40;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function computeFlipDelta(before: RelativeBox, after: RelativeBox): FlipDelta {
  return {
    dx: before.left - after.left,
    dy: before.top - after.top
  };
}

export function hasSignificantDelta(delta: FlipDelta): boolean {
  return Math.abs(delta.dx) >= 1 || Math.abs(delta.dy) >= 1;
}

function measureRelativeCards(container: HTMLElement): Map<string, RelativeBox> | null {
  const cardElements = container.querySelectorAll<HTMLElement>('[data-card-id]');
  if (cardElements.length > MAX_FLIP_ELEMENTS) {
    return null;
  }
  const containerRect = container.getBoundingClientRect();
  const scrollLeft = container.scrollLeft;
  const scrollTop = container.scrollTop;
  const map = new Map<string, RelativeBox>();

  for (const el of cardElements) {
    const cardId = el.dataset.cardId;
    if (!cardId) {
      continue;
    }
    const rect = el.getBoundingClientRect();
    map.set(cardId, {
      left: rect.left - containerRect.left + scrollLeft,
      top: rect.top - containerRect.top + scrollTop
    });
  }

  return map;
}

export class CardFlipController {
  private pendingBefore: Map<string, RelativeBox> | null = null;
  private container: HTMLElement | null = null;
  private activeAnimations = new Map<HTMLElement, () => void>();

  setContainer(container: HTMLElement | null): void {
    this.container = container;
  }

  capture(): void {
    if (!this.container || prefersReducedMotion()) {
      this.pendingBefore = null;
      return;
    }
    this.pendingBefore = measureRelativeCards(this.container);
  }

  clear(): void {
    this.pendingBefore = null;
  }

  play(): string[] {
    const beforeMap = this.pendingBefore;
    this.pendingBefore = null;
    if (!beforeMap || !this.container || prefersReducedMotion()) {
      return [];
    }

    const afterMap = measureRelativeCards(this.container);
    if (!afterMap) {
      return [];
    }

    const targets: Array<{ cardId: string; el: HTMLElement; delta: FlipDelta }> = [];
    for (const [cardId, afterBox] of afterMap) {
      const beforeBox = beforeMap.get(cardId);
      if (!beforeBox) {
        continue;
      }
      const delta = computeFlipDelta(beforeBox, afterBox);
      if (!hasSignificantDelta(delta)) {
        continue;
      }
      const el = this.container.querySelector<HTMLElement>(`[data-card-id="${cardId}"]`);
      if (!el) {
        continue;
      }
      targets.push({ cardId, el, delta });
    }

    if (targets.length === 0) {
      return [];
    }

    const animatedCardIds: string[] = [];
    for (const { cardId, el, delta } of targets) {
      this.activeAnimations.get(el)?.();
      animatedCardIds.push(cardId);
      el.style.transition = 'none';
      el.style.transform = `translate3d(${delta.dx}px, ${delta.dy}px, 0)`;
    }

    void this.container.offsetHeight;

    for (const { el } of targets) {
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) {
          return;
        }
        cleaned = true;
        el.removeEventListener('transitionend', onTransitionEnd);
        clearTimeout(timer);
        el.style.transition = '';
        el.style.transform = '';
        this.activeAnimations.delete(el);
      };

      const onTransitionEnd = (event: TransitionEvent) => {
        if (event.target === el && event.propertyName === 'transform') {
          cleanup();
        }
      };

      const timer = setTimeout(cleanup, FLIP_DURATION_MS + 40);
      this.activeAnimations.set(el, cleanup);
      el.addEventListener('transitionend', onTransitionEnd);

      el.style.transition = `transform ${FLIP_DURATION_MS}ms ${FLIP_EASING}`;
      el.style.transform = 'translate3d(0, 0, 0)';
    }

    return animatedCardIds;
  }
}
