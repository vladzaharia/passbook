import { Moon, Sun } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../../lib/motion.ts';
import { SegmentedControl } from '../segmented-control.tsx';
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
  children,
}: PreviewFrameProps) {
  const [step, setStep] = useState<PreviewStep>('verdict');
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (playKey === undefined || prefersReducedMotion()) {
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
  }, [playKey]);
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-3" data-preview-frame>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-fg-strong">{title}</h2>
        <div className="flex flex-wrap items-center gap-2">
          {draft ? (
            <SegmentedControl
              label="Preview source"
              value={draft.showing}
              onValueChange={draft.onChange}
              options={[
                { value: 'saved', label: 'Saved' },
                { value: 'unsaved', label: 'Unsaved' },
              ]}
            />
          ) : null}
          <SegmentedControl
            label="Theme"
            value={theme}
            onValueChange={onTheme}
            options={[
              { value: 'dark', label: 'Dark', icon: Moon },
              { value: 'light', label: 'Light', icon: Sun },
            ]}
          />
        </div>
      </header>
      <div className="min-w-0 overflow-x-auto">
        <SegmentedControl
          label="Preview state"
          options={tabs}
          value={tab}
          onValueChange={onTab}
          block
          className="min-w-max"
        />
      </div>
      <div
        data-step={step}
        data-theme-preview={theme}
        className="overflow-hidden rounded-lg border border-border bg-surface-sunken"
      >
        {typeof children === 'function' ? children(step) : children}
      </div>
      <SegmentedControl
        label="Scan step"
        value={step}
        onValueChange={setStep}
        block
        options={PREVIEW_STEPS.map((value) => ({ value, label: stepLabels[value] }))}
      />
      {autoReadout ? <p className="text-xs text-fg-muted">{autoReadout}</p> : null}
    </section>
  );
}
