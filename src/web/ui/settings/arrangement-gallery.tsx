import { cn } from '../../lib/cn.ts';

export type DisplaySlot = 'main' | 'cover' | 'external';
export type DisplayRole = 'scanner' | 'operator' | 'customer' | 'off';

export interface ArrangementDisplay {
  slot: DisplaySlot;
  /** The role's name from copy: "Operator", "Guest screen", "Off". */
  roleLabel: string;
  role: DisplayRole;
}

export interface ArrangementCardSpec {
  id: string;
  /** From `scan-arrangements` copy, keyed by id. */
  label: string;
  displays: readonly ArrangementDisplay[];
}

const SLOT_LABEL: Record<DisplaySlot, string> = {
  main: 'Main',
  cover: 'Cover',
  external: 'Plug-in',
};

function Display({ display, labels }: { display: ArrangementDisplay; labels: typeof SLOT_LABEL }) {
  const off = display.role === 'off';
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-1" data-slot={display.slot}>
      <div
        data-role={display.role}
        className={cn(
          'flex w-full max-w-[5.5rem] items-center justify-center rounded-md border-2 p-1 text-center text-[10px] leading-tight font-medium',
          display.slot === 'main' && 'aspect-[3/4]',
          display.slot === 'cover' && 'aspect-[3/5] max-w-[3.25rem]',
          display.slot === 'external' && 'aspect-[16/10]',
          off
            ? 'border-dashed border-border text-fg-muted'
            : display.role === 'customer'
              ? 'border-accent bg-accent-subtle text-accent-fg'
              : 'border-border-strong bg-surface-sunken text-fg-strong',
        )}
      >
        <span className="break-words">{display.roleLabel}</span>
      </div>
      <span className="text-[11px] text-fg-muted">{labels[display.slot]}</span>
    </div>
  );
}

export interface ArrangementGalleryProps {
  label: string;
  arrangements: readonly ArrangementCardSpec[];
  value: string;
  onValueChange: (id: string) => void;
  slotLabels?: Partial<typeof SLOT_LABEL>;
}

/** Cards that draw where each role sits: main, cover and plug-in displays, each with its role. */
export function ArrangementGallery({
  label,
  arrangements,
  value,
  onValueChange,
  slotLabels,
}: ArrangementGalleryProps) {
  const labels = { ...SLOT_LABEL, ...slotLabels };
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {arrangements.map((card) => {
        const on = card.id === value;
        return (
          // biome-ignore lint/a11y/useSemanticElements: a card with a drawing is a radio, not an input
          <button
            key={card.id}
            type="button"
            role="radio"
            aria-checked={on}
            data-arrangement={card.id}
            onClick={() => onValueChange(card.id)}
            className={cn(
              'flex min-w-0 cursor-pointer flex-col gap-2 rounded-lg border bg-surface-raised p-3 text-left',
              on
                ? 'border-accent shadow-[0_0_0_1px_var(--pk-accent)]'
                : 'border-border-strong hover:border-fg-muted',
            )}
          >
            <span className="flex min-h-24 items-end justify-center gap-2" aria-hidden>
              {card.displays.map((d) => (
                <Display key={d.slot} display={d} labels={labels} />
              ))}
            </span>
            <span className="text-sm font-medium text-fg-strong">{card.label}</span>
            <span className="sr-only">
              {card.displays.map((d) => `${labels[d.slot]}: ${d.roleLabel}`).join(', ')}
            </span>
          </button>
        );
      })}
    </div>
  );
}
