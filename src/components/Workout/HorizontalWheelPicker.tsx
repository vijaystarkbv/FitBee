import React, { useRef, useEffect, useMemo, useCallback } from 'react';

interface HorizontalWheelPickerProps {
  value: number;
  onChange: (val: number) => void;
  min?: number;
  max?: number;
}

const ITEM_WIDTH = 40;

export const HorizontalWheelPicker: React.FC<HorizontalWheelPickerProps> = ({
  value,
  onChange,
  min = 0,
  max = 60,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(false);

  const safeMax = Math.max(max, value, min);
  const items = useMemo(
    () => Array.from({ length: safeMax - min + 1 }, (_, i) => min + i),
    [min, safeMax]
  );

  // Scroll to selected item cleanly on mount or external value change
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const idx = Math.max(0, Math.min(items.length - 1, value - min));
    const selectedElement = el.children[idx] as HTMLElement | undefined;
    if (selectedElement) {
      const targetLeft = selectedElement.offsetLeft - el.clientWidth / 2 + selectedElement.clientWidth / 2;
      if (Math.abs(el.scrollLeft - targetLeft) > 2) {
        el.scrollTo({
          left: targetLeft,
          behavior: isMountedRef.current ? 'smooth' : 'auto',
        });
      }
    }
    isMountedRef.current = true;
  }, [value, min, items.length]);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    };
  }, []);

  const handleScroll = useCallback(() => {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      const el = containerRef.current;
      if (!el) return;
      const idx = Math.max(0, Math.min(items.length - 1, Math.round(el.scrollLeft / ITEM_WIDTH)));
      const nextVal = items[idx];
      if (nextVal !== undefined && nextVal !== value) {
        onChange(nextVal);
      }
    }, 90);
  }, [items, value, onChange]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (value < safeMax) onChange(value + 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (value > min) onChange(value - 1);
    }
  };

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: 44,
        backgroundColor: 'var(--fb-surface-2)',
        borderRadius: 14,
        border: '1.5px solid var(--fb-border-strong)',
        display: 'flex',
        alignItems: 'center',
        overflow: 'hidden',
        boxSizing: 'border-box',
      }}
    >
      {/* Center Active Highlight Box */}
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: 4,
          bottom: 4,
          width: ITEM_WIDTH,
          transform: 'translateX(-50%)',
          backgroundColor: 'var(--fb-surface)',
          borderRadius: 10,
          border: '1.5px solid var(--fb-accent)',
          boxShadow: '0 2px 8px var(--fb-accent-glow)',
          pointerEvents: 'none',
          zIndex: 1,
        }}
      />

      {/* Horizontal Scroll Container */}
      <div
        ref={containerRef}
        role="listbox"
        tabIndex={0}
        aria-label="Select number"
        onScroll={handleScroll}
        onKeyDown={handleKeyDown}
        style={{
          display: 'flex',
          alignItems: 'center',
          overflowX: 'auto',
          scrollSnapType: 'x mandatory',
          width: '100%',
          height: '100%',
          paddingLeft: 'calc(50% - 20px)',
          paddingRight: 'calc(50% - 20px)',
          boxSizing: 'border-box',
          scrollbarWidth: 'none',
          msOverflowStyle: 'none',
          outline: 'none',
        }}
      >
        {items.map((num) => {
          const isSelected = num === value;
          return (
            <div
              key={num}
              role="option"
              aria-selected={isSelected}
              onClick={() => onChange(num)}
              style={{
                flex: `0 0 ${ITEM_WIDTH}px`,
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                scrollSnapAlign: 'center',
                fontSize: isSelected ? 16 : 13,
                fontWeight: isSelected ? 700 : 500,
                color: isSelected ? 'var(--fb-accent-text)' : 'var(--fb-text-muted)',
                cursor: 'pointer',
                zIndex: 2,
                userSelect: 'none',
                boxSizing: 'border-box',
              }}
            >
              {num}
            </div>
          );
        })}
      </div>
    </div>
  );
};
