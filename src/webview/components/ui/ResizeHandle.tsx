import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { clampSectionHeight } from '../../utils/layoutPersistence';

export interface ResizeHandleProps {
  ariaLabel: string;
  currentHeight: number;
  minHeight: number;
  maxHeight: number;
  defaultHeight: number;
  onResize: (nextHeight: number) => void;
  onResizeEnd?: (finalHeight: number) => void;
  onReset?: () => void;
}

const DEFAULT_KEYBOARD_STEP = 20;

/**
 * Pure helper computing the next clamped height for keyboard resizing
 * (`ArrowDown`, `ArrowUp`, `Home`), or `null` for unrelated keys.
 */
export function computeNextKeyboardHeight(
  key: string,
  currentHeight: number,
  minHeight: number,
  maxHeight: number,
  defaultHeight: number,
  step = DEFAULT_KEYBOARD_STEP,
): number | null {
  switch (key) {
    case 'ArrowDown':
      return clampSectionHeight(
        currentHeight + step,
        minHeight,
        maxHeight,
        defaultHeight,
      );
    case 'ArrowUp':
      return clampSectionHeight(
        currentHeight - step,
        minHeight,
        maxHeight,
        defaultHeight,
      );
    case 'Home':
      return clampSectionHeight(
        defaultHeight,
        minHeight,
        maxHeight,
        defaultHeight,
      );
    default:
      return null;
  }
}

/**
 * Accessible horizontal separator handle that resizes the section above it
 * via pointer-captured vertical drag, double-click reset, or keyboard arrows.
 */
export function ResizeHandle({
  ariaLabel,
  currentHeight,
  minHeight,
  maxHeight,
  defaultHeight,
  onResize,
  onResizeEnd,
  onReset,
}: ResizeHandleProps) {
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isHovered, setIsHovered] = useState<boolean>(false);
  const [isFocused, setIsFocused] = useState<boolean>(false);

  const draggingRef = useRef<boolean>(false);
  const startYRef = useRef<number>(0);
  const startHeightRef = useRef<number>(currentHeight);
  const latestHeightRef = useRef<number>(currentHeight);
  const pointerIdRef = useRef<number | null>(null);
  const prevBodyUserSelectRef = useRef<string>('');
  const prevBodyCursorRef = useRef<string>('');

  const restoreBodyStyles = (): void => {
    if (typeof document !== 'undefined' && document.body) {
      document.body.style.userSelect = prevBodyUserSelectRef.current;
      document.body.style.cursor = prevBodyCursorRef.current;
    }
  };

  useEffect(() => {
    return () => {
      if (draggingRef.current) {
        draggingRef.current = false;
        pointerIdRef.current = null;
        if (typeof document !== 'undefined' && document.body) {
          document.body.style.userSelect = prevBodyUserSelectRef.current;
          document.body.style.cursor = prevBodyCursorRef.current;
        }
      }
    };
  }, []);

  const finishDrag = (target?: HTMLDivElement | null): void => {
    if (!draggingRef.current) {
      return;
    }
    draggingRef.current = false;
    const activePointerId = pointerIdRef.current;
    pointerIdRef.current = null;

    if (target && activePointerId !== null) {
      try {
        if (target.hasPointerCapture?.(activePointerId)) {
          target.releasePointerCapture(activePointerId);
        }
      } catch {
        // Ignore when capture was already implicitly released.
      }
    }

    restoreBodyStyles();
    setIsDragging(false);
    onResizeEnd?.(latestHeightRef.current);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    event.preventDefault();

    const initialHeight = clampSectionHeight(
      currentHeight,
      minHeight,
      maxHeight,
      defaultHeight,
    );

    draggingRef.current = true;
    startYRef.current = event.clientY;
    startHeightRef.current = initialHeight;
    latestHeightRef.current = initialHeight;
    pointerIdRef.current = event.pointerId;
    setIsDragging(true);

    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic events or unsupported environments may reject capture.
    }

    if (typeof document !== 'undefined' && document.body) {
      prevBodyUserSelectRef.current = document.body.style.userSelect;
      prevBodyCursorRef.current = document.body.style.cursor;
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'ns-resize';
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!draggingRef.current) {
      return;
    }
    if (pointerIdRef.current !== null && event.pointerId !== pointerIdRef.current) {
      return;
    }

    const deltaY = event.clientY - startYRef.current;
    const nextHeight = clampSectionHeight(
      startHeightRef.current + deltaY,
      minHeight,
      maxHeight,
      defaultHeight,
    );
    latestHeightRef.current = nextHeight;
    onResize(nextHeight);
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>): void => {
    if (pointerIdRef.current !== null && event.pointerId !== pointerIdRef.current) {
      return;
    }
    finishDrag(event.currentTarget);
  };

  const handleDoubleClick = (): void => {
    if (onReset) {
      onReset();
      return;
    }
    onResize(defaultHeight);
    onResizeEnd?.(defaultHeight);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const nextHeight = computeNextKeyboardHeight(
      event.key,
      currentHeight,
      minHeight,
      maxHeight,
      defaultHeight,
    );
    if (nextHeight === null) {
      return;
    }
    event.preventDefault();
    onResize(nextHeight);
    onResizeEnd?.(nextHeight);
  };

  const isEngaged = isDragging || isHovered || isFocused;
  const gripColor = isDragging
    ? 'var(--color-primary-container)'
    : isEngaged
      ? 'var(--color-on-surface-variant)'
      : 'var(--color-outline-variant)';

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={ariaLabel}
      aria-valuenow={currentHeight}
      aria-valuemin={minHeight}
      aria-valuemax={maxHeight}
      tabIndex={0}
      title="Drag to resize (double-click to reset)"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
      style={{
        height: '12px',
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'ns-resize',
        touchAction: 'none',
        userSelect: 'none',
        marginTop: '4px',
        flexShrink: 0,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: '28px',
          height: '3px',
          borderRadius: 'var(--radius-full)',
          backgroundColor: gripColor,
          opacity: isEngaged ? 1 : 0.45,
          transition:
            'background-color var(--motion-state), opacity var(--motion-state)',
        }}
      />
    </div>
  );
}
