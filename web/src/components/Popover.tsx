import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from 'react';
import { createPortal } from 'react-dom';
import { Button, type ButtonProps } from './Button';

export interface PopoverProps {
  triggerLabel: string;
  triggerVariant?: ButtonProps['variant'];
  triggerSize?: ButtonProps['size'];
  align?: 'start' | 'end';
  children: (close: () => void) => ReactNode;
}

export function Popover({
  triggerLabel,
  triggerVariant = 'secondary',
  triggerSize = 'sm',
  align = 'end',
  children
}: PopoverProps) {
  const [open, setOpen] = useState(false);
  const [portalStyle, setPortalStyle] = useState<CSSProperties | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl || typeof window === 'undefined') {
      return;
    }
    const triggerRect = triggerEl.getBoundingClientRect();
    const surfaceHeight = surfaceRef.current?.offsetHeight ?? 200;
    const surfaceWidth = surfaceRef.current?.offsetWidth ?? 240;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const gap = 6;

    const fitsBelow = triggerRect.bottom + gap + surfaceHeight <= viewportHeight - 12;
    const top = fitsBelow
      ? triggerRect.bottom + gap
      : Math.max(12, triggerRect.top - gap - surfaceHeight);

    const rawLeft = align === 'end' ? triggerRect.right - surfaceWidth : triggerRect.left;
    const left = Math.max(12, Math.min(rawLeft, viewportWidth - surfaceWidth - 12));

    setPortalStyle({
      position: 'fixed',
      top: `${Math.round(top)}px`,
      left: `${Math.round(left)}px`,
      zIndex: 60
    });
  }, [align]);

  useLayoutEffect(() => {
    if (!open) {
      setPortalStyle(null);
      return;
    }
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      const inAnchor = containerRef.current?.contains(target) ?? false;
      const inSurface = surfaceRef.current?.contains(target) ?? false;
      if (!inAnchor && !inSurface) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleReposition = () => {
      updatePosition();
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, updatePosition]);

  const surfaceNode = open ? (
    <div
      ref={surfaceRef}
      id={panelId}
      role="dialog"
      style={portalStyle ?? undefined}
      className={`tandem-popover-surface tandem-popover-surface--${align}`}
      data-no-dnd="true"
      onMouseDown={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {children(() => {
        setOpen(false);
        triggerRef.current?.focus();
      })}
    </div>
  ) : null;

  return (
    <div ref={containerRef} className="tandem-popover-anchor">
      <Button
        ref={triggerRef}
        variant={triggerVariant}
        size={triggerSize}
        aria-expanded={open}
        aria-controls={panelId}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
      >
        {triggerLabel}
      </Button>
      {surfaceNode
        ? typeof document !== 'undefined'
          ? createPortal(surfaceNode, document.body)
          : surfaceNode
        : null}
    </div>
  );
}
