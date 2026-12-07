import { Moon, Sun } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/cn.ts';
import { prefersReducedMotion } from '../../lib/motion.ts';
import { SegmentedControl } from '../segmented-control.tsx';
import { Select } from '../select.tsx';
import { SETTINGS_COPY } from './copy.ts';
import { PREVIEW_STEPS, type PreviewStep } from './types.ts';

export interface PreviewFrameProps {
  /** "As guests see it" or "As staff see it". */
  title: string;
  tabs: readonly { value: string; label: string }[];
  tab: string;
  onTab: (value: string) => void;
  theme: 'dark' | 'light';
  onTheme: (theme: 'dark' | 'light') => void;
  /** Present only with unsaved changes: previews the draft or the saved value. */
  draft?: { showing: 'saved' | 'unsaved'; onChange: (showing: 'saved' | 'unsaved') => void };
  /** "Auto · now Landscape 1920×1080", from the heartbeat. */
  autoReadout?: string;
  /** Change this when a preset is picked: the frame plays idle, scan, verdict. */
  playKey?: string | number;
  stepLabels?: Record<PreviewStep, string>;
  /**
   * Draw the Idle, Scan, Verdict bar (the default). A kind whose states are not a scan timeline
   * (a lobby's walk-in, back soon, offline, locked) passes false: no bar, no playback.
   */
  steps?: boolean;
  /** The kind's real preview, rendered for the step. */
  children: ReactNode | ((step: PreviewStep) => ReactNode);
}

const STEP_MS = 900;
const LABELS: Record<PreviewStep, string> = { idle: 'Idle', scan: 'Scan', verdict: 'Verdict' };

/**
 * The preview pane. Under reduced motion it never plays: the verdict frame shows still and only
 * the step buttons move it.
 */
export function PreviewFrame({
  title,
  tabs,
  tab,
  onTab,
  theme,
  onTheme,
  draft,
  autoReadout,
  playKey,
  stepLabels = LABELS,
  steps = true,
  children,
}: PreviewFrameProps) {
  const [step, setStep] = useState<PreviewStep>('verdict');
  const room = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  // Tabs that do not fit in one row become a select: nothing is cut off or scrolled away.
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
  // The key the effect last saw: StrictMode re-runs it with the same key and must not play.
  const seen = useRef(playKey);
  useEffect(() => {
    if (seen.current === playKey) return;
    seen.current = playKey;
    if (!steps || playKey === undefined || prefersReducedMotion()) {
      setStep('verdict');
      return;
    }
    setStep('idle');
    const a = setTimeout(() => setStep('scan'), STEP_MS);
    const b = setTimeout(() => setStep('verdict'), STEP_MS * 2);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [playKey, steps]);
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-3" data-preview-frame>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-fg-strong">{title}</h2>
        <div className="flex flex-wrap items-center gap-2">
          {draft ? (
            <SegmentedControl
              label={SETTINGS_COPY.previewSource}
              value={draft.showing}
              onValueChange={draft.onChange}
              options={[
                { value: 'saved', label: SETTINGS_COPY.saved },
                { value: 'unsaved', label: SETTINGS_COPY.unsaved },
              ]}
            />
          ) : null}
          <SegmentedControl
            label={SETTINGS_COPY.theme}
            value={theme}
            onValueChange={onTheme}
            options={[
              { value: 'dark', label: SETTINGS_COPY.dark, icon: Moon },
              { value: 'light', label: SETTINGS_COPY.light, icon: Sun },
            ]}
          />
        </div>
      </header>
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
      <div
        data-step={step}
        // The pane re-scopes the theme tokens, so the Marquee renderer draws in the chosen theme
        // whatever the Console is in.
        data-theme={theme}
        className="overflow-hidden rounded-lg border border-border bg-surface-sunken text-fg"
      >
        {typeof children === 'function' ? children(step) : children}
      </div>
      {steps ? (
        <SegmentedControl
          label={SETTINGS_COPY.scanStep}
          value={step}
          onValueChange={setStep}
          block
          options={PREVIEW_STEPS.map((value) => ({ value, label: stepLabels[value] }))}
        />
      ) : null}
      {autoReadout ? <p className="text-xs text-fg-muted">{autoReadout}</p> : null}
    </section>
  );
}
