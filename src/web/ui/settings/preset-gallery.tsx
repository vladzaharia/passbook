import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from 'react';
import { cn } from '../../lib/cn.ts';
import { Button } from '../button.tsx';
import { SegmentedControl } from '../segmented-control.tsx';
import { SETTINGS_COPY } from './copy.ts';
import { SourceChip } from './source-chip.tsx';
import type { SecurityRule } from './types.ts';

export interface PresetCardSpec {
  id: string;
  /** A use-based name from copy: "Door", "Front desk". No subtitle. */
  label: string;
  /** The kind's real exported preview, fed the fixed sample, in the chosen verdict state. */
  preview?: (outcome: string) => ReactNode;
  /** One line under the name when there is no preview: a compact text card. */
  summary?: string;
  /** The groups applying it replaces. Security groups are dropped by the kit. */
  replaces: readonly { key: string; label: string; security?: SecurityRule | 'unknown' }[];
}

export interface PresetGalleryProps {
  label: string;
  presets: readonly PresetCardSpec[];
  /** The preset in force, or none. */
  current?: { id: string; edited: boolean };
  /** Fills the draft. Nothing is saved until the SaveBar. */
  onApply: (id: string) => void;
  replacesLabel?: string;
  /** The verdict states every card shows, from copy: "Ready" and "Refused". The first is shown first. */
  outcomes: readonly { value: string; label: string }[];
  outcomesLabel?: string;
}

const KEY_STEP: Record<string, 1 | -1> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

/**
 * Nine cards, one radiogroup. Choosing a card opens an inline diff ("Replaces: Modules, Verdict");
 * Apply fills the draft. Security groups never appear in the diff.
 */
export function PresetGallery({
  label,
  presets,
  current,
  onApply,
  replacesLabel = SETTINGS_COPY.replaces,
  outcomes,
  outcomesLabel = SETTINGS_COPY.verdictState,
}: PresetGalleryProps) {
  const [outcome, setOutcome] = useState(outcomes[0]?.value ?? '');
  const [picked, setPicked] = useState<string | null>(null);
  // Arrows move focus only; Space and Enter pick. Picking opens the diff, so focus never does.
  const [focused, setFocused] = useState<string | null>(null);
  const groupId = useId();
  const refs = useRef<(HTMLDivElement | null)[]>([]);
  const pending = presets.find((p) => p.id === picked);
  const focusId = focused ?? picked ?? current?.id ?? presets[0]?.id;
  const move = (event: KeyboardEvent, index: number) => {
    const step = KEY_STEP[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (index + step + presets.length) % presets.length;
    setFocused(presets[next]?.id ?? null);
    refs.current[next]?.focus();
  };
  return (
    <div className="flex flex-col gap-3">
      {/* One 44 px row: the verdict toggle (or the gallery name) left, the diff and Apply right. It never grows, so picking a card moves nothing. */}
      <div className="flex min-h-11 items-center justify-between gap-3" data-diff-slot>
        {outcomes.length > 1 ? (
          <SegmentedControl
            label={outcomesLabel}
            options={outcomes}
            value={outcome}
            onValueChange={setOutcome}
          />
        ) : (
          <h3 className="shrink-0 text-sm font-medium text-fg-strong">{label}</h3>
        )}
        {pending && (current?.id !== pending.id || current?.edited) ? (
          // biome-ignore lint/a11y/useSemanticElements: an inline diff row, not a form fieldset
          <div
            role="group"
            aria-label={`${SETTINGS_COPY.apply} ${pending.label}`}
            className="flex min-w-0 items-center justify-end gap-2"
          >
            <p className="min-w-0 truncate text-sm text-fg">
              <span className="text-fg-muted">{replacesLabel} </span>
              {pending.replaces
                .filter((r) => !r.security)
                .map((r) => r.label)
                .join(', ')}
            </p>
            <Button variant="ghost" size="sm" onClick={() => setPicked(null)}>
              {SETTINGS_COPY.cancel}
            </Button>
            <Button
              variant="primary"
              size="sm"
              className="shrink-0"
              onClick={() => {
                onApply(pending.id);
                setPicked(null);
              }}
            >
              {SETTINGS_COPY.apply} {pending.label}
            </Button>
          </div>
        ) : null}
      </div>
      <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {presets.map((preset, index) => {
          const active = focusId === preset.id;
          return (
            // biome-ignore lint/a11y/useSemanticElements: a card with a preview is a radio, not an input; a div because a live preview may hold buttons
            <div
              key={preset.id}
              ref={(node) => {
                refs.current[index] = node;
              }}
              role="radio"
              aria-label={preset.label}
              aria-checked={picked ? picked === preset.id : current?.id === preset.id}
              tabIndex={active ? 0 : -1}
              id={`${groupId}-${preset.id}`}
              onClick={() => {
                setFocused(preset.id);
                setPicked(preset.id);
              }}
              onKeyDown={(event) => {
                if (event.key === ' ' || event.key === 'Enter') {
                  event.preventDefault();
                  setFocused(preset.id);
                  setPicked(preset.id);
                } else move(event, index);
              }}
              data-preset={preset.id}
              className={cn(
                'flex min-w-0 cursor-pointer flex-col gap-2 rounded-lg border bg-surface-raised p-2 text-left',
                'transition-[border-color,box-shadow] duration-[var(--pk-dur-fast,120ms)]',
                (picked ? picked === preset.id : current?.id === preset.id)
                  ? 'border-accent shadow-[0_0_0_1px_var(--pk-accent)]'
                  : 'border-border-strong hover:border-fg-muted',
              )}
            >
              {preset.preview ? (
                <span className="pointer-events-none block aspect-video overflow-hidden rounded-md border border-border bg-surface-sunken">
                  {preset.preview(outcome)}
                </span>
              ) : null}
              <span className="flex min-h-6 items-center justify-between gap-2 text-sm font-medium text-fg-strong">
                <span className="truncate">{preset.label}</span>
                {current?.id === preset.id ? (
                  <SourceChip
                    source="preset"
                    label={current.edited ? SETTINGS_COPY.inUseEdited : SETTINGS_COPY.inUse}
                  />
                ) : null}
              </span>
              {preset.preview ? null : (
                <span className="truncate min-h-5 text-xs text-fg-muted">{preset.summary}</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
