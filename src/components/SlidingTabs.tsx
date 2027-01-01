/* Lucian UX/UI Prompt #039 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#039 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface SlidingTabItem {
  id: string;
  label: string;
  count?: number;
}

interface SlidingTabsProps {
  items: SlidingTabItem[];
  value: string;
  onChange: (id: string) => void;
  ariaLabel: string;
  className?: string;
}

export const SlidingTabs: React.FC<SlidingTabsProps> = ({
  items,
  value,
  onChange,
  ariaLabel,
  className = '',
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [thumb, setThumb] = useState<{ x: number; w: number; ready: boolean }>({
    x: 4,
    w: 0,
    ready: false,
  });

  const measure = useCallback(() => {
    const idx = items.findIndex((item) => item.id === value);
    const activeBtn = idx >= 0 ? btnRefs.current[idx] : btnRefs.current[0];
    if (!activeBtn) return;
    setThumb({
      x: activeBtn.offsetLeft,
      w: activeBtn.offsetWidth,
      ready: true,
    });
  }, [items, value]);

  useLayoutEffect(() => {
    measure();
  }, [measure]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(track);
    return () => ro.disconnect();
  }, [measure]);

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir || items.length === 0) return;
    e.preventDefault();
    const nextIdx = (idx + dir + items.length) % items.length;
    onChange(items[nextIdx].id);
    btnRefs.current[nextIdx]?.focus();
  };

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`ux u039-track ${className}`}
    >
      {thumb.ready && thumb.w > 0 && (
        <span
          aria-hidden="true"
          className="u039-thumb"
          style={{
            width: `${thumb.w}px`,
            transform: `translateX(${thumb.x}px)`,
          }}
        />
      )}
      {items.map((item, idx) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className="u039-tab cursor-pointer"
          >
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span
                className={`ml-1.5 text-[11px] tabular-nums ${
                  selected ? 'opacity-80' : 'opacity-60'
                }`}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
