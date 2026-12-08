import { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/cn.ts';
import { SegmentedControl } from '../segmented-control.tsx';
import { Select } from '../select.tsx';
import { SETTINGS_COPY } from './copy.ts';

export interface FitTabsProps {
  tabs: readonly { value: string; label: string }[];
  tab: string;
  onTab: (value: string) => void;
}

/** Preview tabs that never scroll: those that do not fit in one row become a select. */
export function FitTabs({ tabs, tab, onTab }: FitTabsProps) {
  const room = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const measure = useCallback(() => {
    const box = room.current;
    const row = strip.current;
    if (box && row) setCompact(row.offsetWidth > box.clientWidth + 1);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tab list changes the strip's width
  useEffect(() => {
    measure();
    const box = room.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [measure, tabs]);
  return (
    <div ref={room} className="relative min-w-0" data-compact={compact}>
      <div
        ref={strip}
        aria-hidden={compact}
        className={cn('w-max', compact && 'pointer-events-none invisible absolute left-0 top-0')}
      >
        <SegmentedControl
          label={SETTINGS_COPY.previewState}
          options={tabs}
          value={tab}
          onValueChange={onTab}
        />
      </div>
      {compact ? (
        <Select
          aria-label={SETTINGS_COPY.previewState}
          options={tabs}
          value={tab}
          onValueChange={onTab}
          className="w-full"
        />
      ) : null}
    </div>
  );
}
