import { prefersReducedMotion } from '../../../lib/motion.ts';
import { useResolvedTheme } from '../../../lib/theme.tsx';
import { LiveCodeMark } from '../../../ui/live-code-mark.tsx';
import './live-code-seal.css';

/** The product name beside the mark: a brand word, not copy. */
const WORD = 'LiveCode';

/**
 * Attract: the plain mark, open ring. Renders nothing unless the door accepts LiveCode (the
 * `liveCodeMark` flag); the read never waits on it.
 */
export function LiveCodeIdle({ on }: { on: boolean }) {
  const scheme = useResolvedTheme();
  if (!on) return null;
  return (
    <span className="klc-idle" data-testid="kiosk-livecode-idle">
      <LiveCodeMark size={32} tone="foil" scheme={scheme} state="open" />
    </span>
  );
}

/**
 * Beside an ok result: the sealed mark, mono, 48 px or more, in the result's on-colour. The word
 * slides out after 220 ms; with reduced motion it is simply there. The caller shows it only on an
 * ok verdict, online, and only with the flag on: never a refusal, hold or offline result.
 */
export function LiveCodeSeal({ on }: { on: boolean }) {
  if (!on) return null;
  const still = prefersReducedMotion();
  return (
    <p className="klc-seal" data-testid="kiosk-livecode-seal" data-still={still ? '' : undefined}>
      <LiveCodeMark size={48} tone="mono" state="sealed" decorative />
      <span className="klc-word">{WORD}</span>
    </p>
  );
}
