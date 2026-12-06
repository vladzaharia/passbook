import type { CSSProperties } from 'react';
import { type PassCodeRun, passCodeDigitColour, passCodeGroups } from '@/shared/pass-code-text.ts';
import { cn } from '../lib/cn.ts';
import './pass-code-text.css';

/**
 * A pass code as text: two groups of four in JetBrains Mono 700, digits in the digit colour, letters in ink.
 * `digitColour` is an org's own colour; under 4.5:1 on `surface` it is dropped and the digits take the ink.
 * Renders nothing for text that is not a pass code. Server pages render the same component (worker/ssr/pass-code-text.tsx).
 */
export function PassCodeText({
  code,
  digitColour,
  surface,
  className,
}: {
  code: string;
  digitColour?: string | null | undefined;
  /** The colour the code sits on, `#rrggbb`. Without it an org colour is not trusted. */
  surface?: string;
  className?: string;
}) {
  const groups = passCodeGroups(code);
  if (!groups) return null;
  const org = surface ? passCodeDigitColour(digitColour, surface) : null;
  const ink = digitColour && !org;
  const style = org ? ({ '--pb-code-digit': org } as CSSProperties) : undefined;
  const run = (r: PassCodeRun, i: number) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: runs of one fixed value
    <span key={i} className={r.digit && !ink ? 'pb-code-digit' : undefined}>
      {r.text}
    </span>
  );
  return (
    <span className={cn('pb-code', className)} style={style}>
      {groups.map((g, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two fixed groups
        <span key={i}>{g.map(run)}</span>
      ))}
    </span>
  );
}
