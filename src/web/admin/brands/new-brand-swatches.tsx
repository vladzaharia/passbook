import { Pipette } from 'lucide-react';
import { type KeyboardEvent, useId, useRef } from 'react';
import { cn } from '@/web/lib/cn.ts';
import { ErrorLine } from '@/web/ui/error-line.tsx';

export interface Swatch {
  name: string;
  hex: string;
}

/** Nine ready accents; "Default" and "Custom" bracket them. The default accent is teal, so it is not repeated. */
export const ACCENTS: readonly Swatch[] = [
  { name: 'Blue', hex: '#2563eb' },
  { name: 'Indigo', hex: '#4f46e5' },
  { name: 'Violet', hex: '#7c3aed' },
  { name: 'Rose', hex: '#e11d48' },
  { name: 'Red', hex: '#dc2626' },
  { name: 'Orange', hex: '#ea580c' },
  { name: 'Amber', hex: '#d97706' },
  { name: 'Green', hex: '#16a34a' },
  { name: 'Slate', hex: '#475569' },
];

export type AccentPick = 'default' | 'custom' | (typeof ACCENTS)[number]['hex'];

/** Which tile an accent value lights. */
export function pickOf(accent: string, custom: boolean): AccentPick {
  if (custom) return 'custom';
  if (accent === '') return 'default';
  return ACCENTS.some((a) => a.hex === accent.toLowerCase()) ? accent.toLowerCase() : 'custom';
}

const KEYS = ['default', ...ACCENTS.map((a) => a.hex), 'custom'] as const;

/** Accent tiles as one radio group: arrows, Home and End move and pick, one tab stop. */
export function AccentTiles({
  pick,
  onPick,
  error,
}: {
  pick: AccentPick;
  onPick: (next: AccentPick) => void;
  error?: string | undefined;
}) {
  const label = useId();
  const root = useRef<HTMLDivElement>(null);
  const errorId = useId();
  const go = (next: number) => {
    onPick(KEYS[next] as AccentPick);
    root.current?.querySelectorAll<HTMLElement>('[role=radio]')[next]?.focus();
  };
  /** Tiles per row as laid out now: the tiles sharing the first one's top edge. */
  const columns = () => {
    const all = [...(root.current?.querySelectorAll<HTMLElement>('[role=radio]') ?? [])];
    const top = all[0]?.offsetTop;
    const n = all.filter((el) => el.offsetTop === top).length;
    return n < all.length ? n : 1;
  };
  const key = (e: KeyboardEvent, i: number) => {
    const n = KEYS.length;
    const next: number | undefined =
      e.key === 'ArrowRight'
        ? (i + 1) % n
        : e.key === 'ArrowLeft'
          ? (i - 1 + n) % n
          : e.key === 'ArrowDown'
            ? (i + columns()) % n
            : e.key === 'ArrowUp'
              ? (i - columns() + n) % n
              : e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? n - 1
                  : undefined;
    if (next === undefined) return;
    e.preventDefault();
    go(next);
  };
  const tiles: { key: AccentPick; name: string; hex?: string }[] = [
    { key: 'default', name: 'Default' },
    ...ACCENTS.map((a) => ({ key: a.hex, name: a.name, hex: a.hex })),
    { key: 'custom', name: 'Custom' },
  ];
  return (
    <div className="@container flex flex-col gap-2">
      <span id={label} className="text-sm font-medium text-fg">
        Accent
      </span>
      <div
        ref={root}
        role="radiogroup"
        aria-labelledby={label}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className="grid grid-cols-3 gap-2 @max-[34rem]:grid-cols-2 @max-[26rem]:grid-cols-1"
      >
        {tiles.map((t, i) => {
          const on = pick === t.key;
          return (
            // biome-ignore lint/a11y/useSemanticElements: tiles with roving focus, like the kit SegmentedControl
            <button
              key={t.key}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              onClick={() => onPick(t.key)}
              onKeyDown={(e) => key(e, i)}
              className={cn(
                'flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-sm',
                'wl-colors focus-visible:outline-2 focus-visible:outline-focus',
                on
                  ? 'border-accent bg-accent-subtle text-fg-strong ring-1 ring-accent ring-inset'
                  : 'border-border bg-surface-raised text-fg hover:bg-surface-hover',
              )}
            >
              <span
                aria-hidden
                style={t.hex ? { backgroundColor: t.hex } : undefined}
                className={cn(
                  'inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border-strong',
                  !t.hex && 'border-dashed bg-surface-sunken text-fg-muted',
                )}
              >
                {t.key === 'custom' ? <Pipette className="size-3" /> : null}
              </span>
              <span className="truncate">{t.name}</span>
            </button>
          );
        })}
      </div>
      {error ? <ErrorLine id={errorId}>{error}</ErrorLine> : null}
    </div>
  );
}
