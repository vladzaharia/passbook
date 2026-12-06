import '../ui/scan-vglyph.css';

/** The one verdict shape map: green circle and check, yellow triangle and "!", red octagon and ×, grey rounded square and pause bars (not checked: offline, no answer). `choose` keeps its own "!" square. */
const SHAPE = {
  ok: <circle cx="36" cy="32" r="30" fill="currentColor" />,
  heads_up: <path d="M31 6Q36-2 41 6L70 55Q74 62 65 62H7Q-2 62 2 55Z" fill="currentColor" />,
  refused: <path d="M23 2H49L66 19V45L49 62H23L6 45V19Z" fill="currentColor" />,
  other: <rect x="5" y="1" width="62" height="62" rx="18" fill="currentColor" />,
} as const;

const MARK = {
  ok: 'm22 32 10 10 19-20',
  refused: 'm26 22 20 20m0-20L26 42',
  checking: 'M22 32v.01M36 32v.01M50 32v.01',
  system: 'M30 21v22M42 21v22',
  other: 'M36 19v16m0 10v1',
} as const;

const markOf = (kind: string): string =>
  kind === 'ok' || kind === 'refused' || kind === 'checking' || kind === 'system'
    ? MARK[kind]
    : MARK.other;

const shapeOf = (kind: string) =>
  kind === 'ok' || kind === 'heads_up' || kind === 'refused' ? SHAPE[kind] : SHAPE.other;

/** `hero` is the verdict card's 72 × 64 band; `disc` is 16 px high for rows, strips and the pass sheet, filled in the verdict's own colour. */
export function VerdictGlyph({ kind, size = 'hero' }: { kind: string; size?: 'hero' | 'disc' }) {
  const disc = size === 'disc';
  return (
    <svg
      aria-hidden
      viewBox="0 0 72 64"
      className={disc ? 'scan-vglyph' : 'scan-verdict-glyph'}
      data-kind={disc ? kind : undefined}
    >
      {shapeOf(kind)}
      <g
        fill="none"
        stroke={disc ? 'var(--vg-on)' : 'var(--vg-mark, var(--v-sheet))'}
        strokeWidth={disc ? 9 : 6.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={markOf(kind)} />
      </g>
    </svg>
  );
}
