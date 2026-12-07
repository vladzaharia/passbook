import type { LiveCodeCueStatus } from '../../../shared/copy/scan-livecode-cue.ts';
import { RING } from '../../../shared/live-code-mark-paint.ts';
import { useResolvedTheme } from '../../lib/theme.tsx';
import { LiveCodeMark } from '../../ui/live-code-mark.tsx';

const GLYPH = {
  expected: 'M8.5 12h7',
  refused: 'M9 9l6 6M15 9l-6 6',
  other: 'M8.5 9h7M8.5 12h7M8.5 15h4.5',
} as const;

/**
 * The cue's round mark. Beside an admit check it is the sealed mark (the ring and three squares, no
 * check of its own); on a verified read with no check beside it, the ring with a check. Expired and
 * offline end on the mark's own caution and grey squares; the rest wear a glyph on the closed ring.
 * Mono at rest: colour only on verified.
 */
export function CueMark({ status, admit }: { status: LiveCodeCueStatus; admit: boolean }) {
  const scheme = useResolvedTheme();
  if (status === 'verified')
    return (
      <LiveCodeMark
        size={22}
        tone="foil"
        scheme={scheme}
        state={admit ? 'sealed' : 'verified'}
        className="lcr-svg"
        decorative
      />
    );
  if (status === 'expired' || status === 'offline' || status === 'unverified')
    return (
      <LiveCodeMark
        size={22}
        tone="mono"
        state={status === 'unverified' ? 'offline' : status}
        className="lcr-svg"
        decorative
      />
    );
  return (
    <svg
      className="lcr-svg lc lcr-glyph"
      width={22}
      height={22}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
    >
      <path className="lcr-ring" d={RING} pathLength={100} strokeWidth={2} />
      <path
        className="lcr-glyph-path"
        d={GLYPH[status]}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
