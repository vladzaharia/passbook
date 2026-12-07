import { LIVE_CODE_CUE_COPY } from '../../../shared/copy/scan-livecode-cue.ts';
import { LiveCodeMark } from '../../ui/live-code-mark.tsx';
import './seal.css';

/**
 * The LiveCode seal on a verified entry: the sealed mark in mono, then the word slides out of it.
 * Decorative: the verdict word is the announcement. Reduced motion shows the end state.
 */
export function Seal({ i = 3, inline = false }: { i?: number; inline?: boolean }) {
  return (
    <div
      className={`mq-seal stg${inline ? ' inline' : ''}`}
      style={{ '--i': i } as React.CSSProperties}
      data-testid="marquee-seal"
    >
      <span className="mq-seal-in">
        <LiveCodeMark size={48} tone="mono" state="sealed" decorative />
        <span className="mq-seal-word" aria-hidden="true">
          {LIVE_CODE_CUE_COPY.word}
        </span>
        <span className="sr-only">{LIVE_CODE_CUE_COPY.sealLine}</span>
      </span>
    </div>
  );
}
